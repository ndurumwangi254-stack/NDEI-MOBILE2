from __future__ import annotations

import atexit
import base64
import functools
import hashlib
import hmac
import http.client
import json
import logging
import mimetypes
import os
import re
import secrets
import signal
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable

BACKEND_DIR = Path(__file__).resolve().parent
ROOT_DIR = BACKEND_DIR.parent
VENDOR_DIR = BACKEND_DIR / "vendor"

if VENDOR_DIR.is_dir() and str(VENDOR_DIR) not in sys.path:
    sys.path.insert(0, str(VENDOR_DIR))
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from flask import Flask, Response, g, jsonify, make_response, request
from werkzeug.exceptions import RequestEntityTooLarge

from backend.db import DatabaseError
from backend.firebase_auth import verify_firebase_id_token
from backend.mpesa_daraja import (
    build_callback_url,
    get_mpesa_config,
    initiate_daraja_stk_push,
    normalize_kenyan_mpesa_phone,
    query_daraja_stk_status,
    verify_callback_token_equal,
)
from backend.pos_store import (
    acknowledge_pending_sync,
    apply_owner_snapshot,
    cancel_sale_in_store,
    consume_repair_part_in_store,
    create_mpesa_transaction_in_store,
    create_repair_in_store,
    create_sale_in_store,
    find_mpesa_transaction_by_checkout_id,
    find_staff_directory_member,
    get_portal_pin_config,
    get_store_state,
    list_recent_mpesa_transactions,
    make_server_id,
    set_portal_pin_config,
    settle_sale_in_store,
    update_mpesa_transaction_in_store,
    update_repair_in_store,
    upsert_staff_in_store,
)

PHOTOS_DIR = ROOT_DIR / ".data" / "product-photos"
DIST_DIR = ROOT_DIR / "dist"
FIREBASE_CONFIG_PATH = ROOT_DIR / "firebase-applet-config.json"

FIREBASE_CONFIG: dict[str, Any] = json.loads(
    FIREBASE_CONFIG_PATH.read_text(encoding="utf-8")
)
FIREBASE_PROJECT_ID = str(FIREBASE_CONFIG.get("projectId", ""))

IS_PROD = os.environ.get("NODE_ENV") == "production"
PRIMARY_OWNER_EMAIL = "ndurumwangi254@gmail.com"
VITE_INTERNAL_HOST = "127.0.0.1"
MAX_JSON_BYTES = 2_500_000


def _pick_free_local_port(preferred: int = 5173) -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind((VITE_INTERNAL_HOST, preferred))
            return preferred
        except OSError:
            pass
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((VITE_INTERNAL_HOST, 0))
        return int(s.getsockname()[1])


VITE_INTERNAL_PORT = (
    int(os.environ["VITE_INTERNAL_PORT"])
    if os.environ.get("VITE_INTERNAL_PORT")
    else (_pick_free_local_port() if not IS_PROD else 5173)
)

_raw_secret = os.environ.get("SESSION_SECRET", "")
SESSION_SECRET = _raw_secret if len(_raw_secret) >= 16 else secrets.token_hex(32)

_rate_lock = threading.Lock()
_verify_attempts: dict[str, dict[str, float | int]] = {}
_portal_pin_attempts: dict[str, dict[str, float | int]] = {}

_vite_proc: subprocess.Popen[bytes] | None = None

logging.getLogger("werkzeug").setLevel(logging.ERROR)

app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = MAX_JSON_BYTES
app.config["JSON_SORT_KEYS"] = False


def resolve_port() -> int:
    args = sys.argv[1:]
    for i, arg in enumerate(args):
        if arg == "--port" and i + 1 < len(args):
            try:
                parsed = int(args[i + 1])
                if parsed > 0:
                    return parsed
            except ValueError:
                pass
        elif arg.startswith("--port="):
            try:
                parsed = int(arg[len("--port=") :])
                if parsed > 0:
                    return parsed
            except ValueError:
                pass

    env_port_str = os.environ.get("PORT", "")
    nginx_port_str = os.environ.get("NGINX_PORT", "")
    try:
        env_port = int(env_port_str) if env_port_str else 0
    except ValueError:
        env_port = 0
    try:
        nginx_port = int(nginx_port_str) if nginx_port_str else 0
    except ValueError:
        nginx_port = 0

    if env_port > 0 and (IS_PROD or env_port != nginx_port):
        return env_port

    try:
        default_port = int(os.environ.get("DEFAULT_APP_PORT") or "3000")
        return default_port if default_port > 0 else 3000
    except ValueError:
        return 3000


PORT = resolve_port()


def _client_ip() -> str:
    xff = request.headers.get("X-Forwarded-For")
    if xff:
        return xff.split(",")[0].strip() or "unknown"
    return request.remote_addr or "unknown"


def _parse_json_dict() -> tuple[dict[str, Any] | None, tuple[Response, int] | None]:
    raw = request.get_data(cache=True)
    if not raw:
        return {}, None
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except Exception:
        return None, (jsonify({"error": "Invalid JSON request body."}), 400)
    if not isinstance(parsed, dict):
        return {}, None
    return parsed, None


def check_verify_rate_limit(client_key: str) -> bool:
    now_ms = int(time.time() * 1000)
    with _rate_lock:
        entry = _verify_attempts.get(client_key)
        if not entry or now_ms > int(entry["resetAt"]):
            _verify_attempts[client_key] = {"count": 1, "resetAt": now_ms + 60_000}
            return True
        if int(entry["count"]) >= 25:
            return False
        entry["count"] = int(entry["count"]) + 1
        return True


def check_portal_pin_rate_limit(client_key: str) -> bool:
    now_ms = int(time.time() * 1000)
    with _rate_lock:
        entry = _portal_pin_attempts.get(client_key)
        if not entry or now_ms > int(entry["resetAt"]):
            _portal_pin_attempts[client_key] = {"count": 1, "resetAt": now_ms + 60_000}
            return True
        if int(entry["count"]) >= 10:
            return False
        entry["count"] = int(entry["count"]) + 1
        return True


def hash_password_scrypt(password: str) -> str:
    salt = secrets.token_hex(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=16384,
        r=8,
        p=1,
        dklen=64,
    )
    return f"{salt}:{derived.hex()}"


def verify_password_scrypt(password: str, stored_hash: str) -> bool:
    parts = stored_hash.split(":")
    if len(parts) != 2:
        return False
    salt, key_hex = parts
    if not re.fullmatch(r"[0-9a-fA-F]{32}", salt) or not re.fullmatch(
        r"[0-9a-fA-F]{128}", key_hex
    ):
        return False
    key_bytes = bytes.fromhex(key_hex)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=16384,
        r=8,
        p=1,
        dklen=64,
    )
    return len(key_bytes) == len(derived) and hmac.compare_digest(key_bytes, derived)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def sign_staff_token(claims: dict[str, Any]) -> str:
    payload = _b64url_encode(json.dumps(claims, separators=(",", ":")).encode("utf-8"))
    sig = _b64url_encode(
        hmac.new(
            SESSION_SECRET.encode("utf-8"),
            payload.encode("utf-8"),
            hashlib.sha256,
        ).digest()
    )
    return f"{payload}.{sig}"


def verify_staff_token(token: str) -> dict[str, Any] | None:
    parts = token.split(".")
    if len(parts) != 2:
        return None
    payload, sig = parts
    if not payload or not sig:
        return None

    expected_sig = _b64url_encode(
        hmac.new(
            SESSION_SECRET.encode("utf-8"),
            payload.encode("utf-8"),
            hashlib.sha256,
        ).digest()
    )
    if not hmac.compare_digest(sig.encode("utf-8"), expected_sig.encode("utf-8")):
        return None

    try:
        parsed = json.loads(_b64url_decode(payload).decode("utf-8"))
        if not isinstance(parsed, dict):
            return None
        exp = parsed.get("exp")
        if not isinstance(exp, (int, float)) or time.time() * 1000 > exp:
            return None
        if not parsed.get("uid") or not parsed.get("email") or not parsed.get("role"):
            return None
        return parsed
    except Exception:
        return None


def build_workspace_for_staff(staff: dict[str, Any]) -> dict[str, Any]:
    store = get_store_state()
    role = staff["role"]
    if role == "owner":
        products = store["products"]
    else:
        products = [{**p, "costPrice": 0} for p in store["products"]]

    sales = store["sales"] if role in ("owner", "attendant") else []
    if role == "technician":
        repairs = [
            r
            for r in store["repairs"]
            if r.get("assignedTechnicianUid") == staff["uid"]
            or r.get("assignedTechnicianUid") == ""
        ]
    else:
        repairs = store["repairs"]

    return {
        "profile": {
            "uid": staff["uid"],
            "email": staff["email"],
            "displayName": staff["displayName"],
            "role": role,
            "locationId": staff["locationId"],
            "active": True,
        },
        "locations": store["locations"],
        "products": products,
        "inventory": store["inventory"],
        "sales": sales,
        "repairs": repairs,
        "staffRoster": store["staffRoster"],
    }


def require_staff_session(fn: Callable[..., Any]) -> Callable[..., Any]:
    @functools.wraps(fn)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return jsonify({"error": "Missing staff session token."}), 401
        token = auth_header[len("Bearer ") :].strip()
        claims = verify_staff_token(token)
        if not claims:
            return (
                jsonify(
                    {"error": "Staff session expired or invalid. Please sign in again."}
                ),
                401,
            )

        store = get_store_state()
        dir_entry = next(
            (
                m
                for m in store["staffDirectory"]
                if str(m.get("email", "")).lower() == str(claims["email"]).lower()
            ),
            None,
        )
        if not dir_entry or not dir_entry.get("active"):
            return (
                jsonify(
                    {
                        "error": "This staff account was suspended or removed by Mr. Ndei."
                    }
                ),
                401,
            )

        g.staff = {
            **claims,
            "role": dir_entry.get("role", claims["role"]),
            "locationId": dir_entry.get("locationId") or claims.get("locationId", ""),
            "displayName": dir_entry.get("fullName") or claims.get("displayName", ""),
        }
        return fn(*args, **kwargs)

    return wrapper


def require_owner_auth(fn: Callable[..., Any]) -> Callable[..., Any]:
    @functools.wraps(fn)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return jsonify({"error": "Missing owner authorization token."}), 401
        id_token = auth_header[len("Bearer ") :].strip()
        try:
            decoded = verify_firebase_id_token(id_token, FIREBASE_PROJECT_ID)
            email = str(decoded.get("email") or "").strip().lower()
            if not email or not decoded.get("email_verified"):
                return (
                    jsonify(
                        {"error": "Verified Google email required for owner sync."}
                    ),
                    403,
                )
            store = get_store_state()
            dir_owner = next(
                (
                    m
                    for m in store["staffDirectory"]
                    if str(m.get("email", "")).lower() == email
                    and m.get("active")
                    and m.get("role") == "owner"
                ),
                None,
            )
            if email != PRIMARY_OWNER_EMAIL and not dir_owner:
                return (
                    jsonify(
                        {"error": "Only the shop owner can authorize this sync."}
                    ),
                    403,
                )
            g.owner_email = email
        except Exception:
            return (
                jsonify({"error": "Invalid or expired owner authorization token."}),
                401,
            )
        return fn(*args, **kwargs)

    return wrapper


def require_pos_operator_auth(fn: Callable[..., Any]) -> Callable[..., Any]:
    @functools.wraps(fn)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return (
                jsonify({"error": "Authentication required to process POS payments."}),
                401,
            )
        token = auth_header[len("Bearer ") :].strip()

        # 1. Check direct staff HMAC session token
        claims = verify_staff_token(token)
        if claims:
            store = get_store_state()
            dir_entry = next(
                (
                    m
                    for m in store["staffDirectory"]
                    if str(m.get("email", "")).lower() == str(claims["email"]).lower()
                ),
                None,
            )
            if not dir_entry or not dir_entry.get("active"):
                return (
                    jsonify({"error": "This staff account is inactive or removed."}),
                    401,
                )
            if dir_entry.get("role") not in ("attendant", "owner"):
                return (
                    jsonify(
                        {
                            "error": "Only attendants or the shop owner can manage M-Pesa payments."
                        }
                    ),
                    403,
                )
            g.operator = {
                "uid": claims["uid"],
                "email": claims["email"],
                "displayName": dir_entry.get("fullName")
                or claims.get("displayName", ""),
                "role": dir_entry["role"],
            }
            return fn(*args, **kwargs)

        # 2. Otherwise verify Firebase ID token (Owner or Google-authenticated staff)
        try:
            decoded = verify_firebase_id_token(token, FIREBASE_PROJECT_ID)
            email = str(decoded.get("email") or "").strip().lower()
            if not email:
                return jsonify({"error": "Valid account email required."}), 403
            store = get_store_state()
            dir_entry = next(
                (
                    m
                    for m in store["staffDirectory"]
                    if str(m.get("email", "")).lower() == email and m.get("active")
                ),
                None,
            )
            is_primary_owner = email == PRIMARY_OWNER_EMAIL and bool(
                decoded.get("email_verified")
            )
            if not is_primary_owner and (
                not dir_entry or dir_entry.get("role") not in ("owner", "attendant")
            ):
                return (
                    jsonify(
                        {
                            "error": "Only attendants or the shop owner can manage M-Pesa payments."
                        }
                    ),
                    403,
                )
            g.operator = {
                "uid": decoded["uid"],
                "email": email,
                "displayName": (
                    (dir_entry.get("fullName") if dir_entry else None)
                    or decoded.get("name")
                    or email.split("@")[0]
                ),
                "role": "owner" if is_primary_owner else dir_entry["role"],
            }
        except Exception:
            return (
                jsonify(
                    {
                        "error": "Session expired or unauthorized. Please sign in again."
                    }
                ),
                401,
            )
        return fn(*args, **kwargs)

    return wrapper


@app.errorhandler(RequestEntityTooLarge)
def handle_payload_too_large(_exc: RequestEntityTooLarge) -> tuple[Response, int]:
    return jsonify({"error": "Payload too large."}), 413


@app.errorhandler(DatabaseError)
def handle_database_error(exc: DatabaseError) -> tuple[Response, int]:
    return jsonify({"error": str(exc)}), 503


@app.after_request
def add_api_cache_headers(response: Response) -> Response:
    if request.path.startswith("/api/") and "Cache-Control" not in response.headers:
        response.headers["Cache-Control"] = "no-store"
    return response


# ---------------------------------------------------------------------------
# Health & Staff Credential Routes
# ---------------------------------------------------------------------------


@app.get("/api/health")
def api_health() -> tuple[Response, int]:
    return jsonify({"ok": True}), 200


@app.post("/api/staff-credentials/hash")
def api_staff_credentials_hash() -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    password = body.get("password")
    if not isinstance(password, str) or len(password) < 6 or len(password) > 128:
        return (
            jsonify({"error": "Password must be between 6 and 128 characters."}),
            400,
        )
    try:
        return jsonify({"passwordHash": hash_password_scrypt(password)}), 200
    except Exception:
        return jsonify({"error": "Unable to hash staff password."}), 500


@app.post("/api/staff-credentials/verify")
def api_staff_credentials_verify() -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    if not check_verify_rate_limit(_client_ip()):
        return (
            jsonify({"error": "Too many login attempts. Wait a minute and try again."}),
            429,
        )

    password = body.get("password")
    password_hash = body.get("passwordHash")
    if (
        not isinstance(password, str)
        or len(password) == 0
        or len(password) > 128
        or not isinstance(password_hash, str)
        or len(password_hash) > 200
    ):
        return (
            jsonify({"valid": False, "error": "Invalid credential payload."}),
            400,
        )
    try:
        return (
            jsonify({"valid": verify_password_scrypt(password, password_hash)}),
            200,
        )
    except Exception:
        return (
            jsonify({"valid": False, "error": "Credential verification failed."}),
            500,
        )


@app.post("/api/auth/staff-login")
def api_staff_login() -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    if not check_verify_rate_limit(_client_ip()):
        return (
            jsonify({"error": "Too many login attempts. Wait a minute and try again."}),
            429,
        )

    login_identifier = body.get("loginIdentifier")
    password = body.get("password")
    if (
        not isinstance(login_identifier, str)
        or len(login_identifier.strip()) < 3
        or len(login_identifier.strip()) > 120
        or not isinstance(password, str)
        or len(password) == 0
        or len(password) > 128
    ):
        return jsonify({"error": "Enter your username and password."}), 400

    store = get_store_state()
    if store["syncedAt"] == 0 and len(store["staffDirectory"]) == 0:
        return (
            jsonify(
                {
                    "code": "store_not_synced",
                    "error": "Shop staff directory is not synced yet. Ask Mr. Ndei to sign in once on Owner Dashboard.",
                }
            ),
            404,
        )

    entry = find_staff_directory_member(login_identifier)
    if not entry:
        return (
            jsonify(
                {
                    "error": "Invalid username or password. Check with Mr. Ndei for your login details."
                }
            ),
            401,
        )
    if not entry.get("active"):
        return (
            jsonify({"error": "This staff account is suspended. Contact Mr. Ndei."}),
            403,
        )
    if entry.get("role") == "owner":
        return (
            jsonify({"error": "Owner Oversight accounts must sign in with Google."}),
            403,
        )
    if not entry.get("passwordHash"):
        return (
            jsonify(
                {
                    "code": "no_terminal_password",
                    "error": "No password has been set for this staff account. Ask Mr. Ndei to reset your password.",
                }
            ),
            400,
        )

    try:
        valid = verify_password_scrypt(password, str(entry["passwordHash"]))
        if not valid:
            return (
                jsonify(
                    {
                        "error": "Invalid username or password. Check with Mr. Ndei for your login details."
                    }
                ),
                401,
            )

        claims = {
            "uid": entry.get("uid") or entry["email"],
            "email": entry["email"],
            "displayName": entry.get("fullName", ""),
            "role": entry["role"],
            "locationId": entry.get("locationId") or "karatina-main",
            "exp": int(time.time() * 1000) + 12 * 60 * 60 * 1000,
        }
        token = sign_staff_token(claims)
        return (
            jsonify(
                {
                    "token": token,
                    "workspace": build_workspace_for_staff(claims),
                }
            ),
            200,
        )
    except Exception:
        return jsonify({"error": "Credential verification failed."}), 500


# ---------------------------------------------------------------------------
# Staff Portal Unlock PIN Routes
# ---------------------------------------------------------------------------


@app.get("/api/portal-pin/status")
def api_portal_pin_status() -> tuple[Response, int]:
    cfg = get_portal_pin_config()
    return jsonify({"enabled": bool(cfg["enabled"])}), 200


@app.post("/api/portal-pin/verify")
def api_portal_pin_verify() -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    if not check_portal_pin_rate_limit(_client_ip()):
        return (
            jsonify(
                {
                    "unlocked": False,
                    "error": "Too many PIN attempts. Please wait a minute and try again.",
                }
            ),
            429,
        )

    cfg = get_portal_pin_config()
    if not cfg["enabled"] or not cfg["pinHash"]:
        return jsonify({"unlocked": True, "enabled": False}), 200

    pin = body.get("pin")
    if not isinstance(pin, str) or not re.fullmatch(r"\d{4}", pin.strip()):
        return (
            jsonify(
                {
                    "unlocked": False,
                    "error": "Enter a valid 4-digit PIN.",
                }
            ),
            400,
        )

    try:
        valid = verify_password_scrypt(pin.strip(), str(cfg["pinHash"]))
    except Exception:
        return (
            jsonify({"unlocked": False, "error": "Unable to verify PIN right now."}),
            500,
        )

    if not valid:
        return (
            jsonify(
                {
                    "unlocked": False,
                    "error": "Incorrect Staff Portal PIN. Please try again.",
                }
            ),
            403,
        )

    unlock_token = sign_staff_token(
        {
            "uid": "portal_unlock",
            "email": "portal@ndeimobile.local",
            "role": "portal_unlock",
            "scope": "portal_unlock",
            "exp": int(time.time() * 1000) + 2 * 60 * 60 * 1000,
        }
    )
    return jsonify({"unlocked": True, "enabled": True, "unlockToken": unlock_token}), 200


@app.get("/api/portal-pin/config")
@require_owner_auth
def api_portal_pin_get_config() -> tuple[Response, int]:
    cfg = get_portal_pin_config()
    return (
        jsonify(
            {
                "enabled": bool(cfg["enabled"]),
                "updatedAt": int(cfg["updatedAt"] or 0),
            }
        ),
        200,
    )


@app.post("/api/portal-pin/config")
@require_owner_auth
def api_portal_pin_set_config() -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    if body.get("clear") is True:
        result = set_portal_pin_config(None)
        return jsonify({"ok": True, **result}), 200

    pin = body.get("pin")
    if not isinstance(pin, str) or not re.fullmatch(r"\d{4}", pin.strip()):
        return (
            jsonify({"error": "Staff Portal PIN must be exactly 4 numeric digits."}),
            400,
        )

    try:
        pin_hash = hash_password_scrypt(pin.strip())
    except Exception:
        return jsonify({"error": "Unable to secure Staff Portal PIN."}), 500

    result = set_portal_pin_config(pin_hash)
    return jsonify({"ok": True, **result}), 200


# ---------------------------------------------------------------------------
# POS Workspace, Sales, and Repair Routes
# ---------------------------------------------------------------------------


@app.get("/api/pos/workspace")
@require_staff_session
def api_pos_workspace() -> tuple[Response, int]:
    return jsonify(build_workspace_for_staff(g.staff)), 200


@app.post("/api/pos/sales")
@require_staff_session
def api_pos_create_sale() -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    staff = g.staff
    if staff["role"] not in ("attendant", "owner"):
        return (
            jsonify({"error": "Only shop attendants or owner can process POS sales."}),
            403,
        )

    loc_id = body.get("locationId")
    items = body.get("items")
    pay_method = body.get("paymentMethod")
    pay_status = body.get("paymentStatus")
    if (
        not isinstance(loc_id, str)
        or not isinstance(items, list)
        or pay_method not in ("cash", "mpesa", "card", "credit")
        or pay_status not in ("paid", "unpaid")
    ):
        return jsonify({"error": "Invalid POS order payload."}), 400

    try:
        discount_val = float(body.get("discount") or 0)
    except (TypeError, ValueError):
        discount_val = 0.0
    amt_rec = body.get("amountReceived")
    chg_due = body.get("changeDue")

    try:
        sale = create_sale_in_store(
            location_id=loc_id,
            attendant_uid=staff["uid"],
            attendant_name=staff["displayName"],
            customer_name=(
                body.get("customerName")
                if isinstance(body.get("customerName"), str)
                else ""
            ),
            customer_phone=(
                body.get("customerPhone")
                if isinstance(body.get("customerPhone"), str)
                else ""
            ),
            items=items,
            discount=discount_val,
            payment_method=pay_method,
            mpesa_ref=(
                body.get("mpesaRef") if isinstance(body.get("mpesaRef"), str) else ""
            ),
            amount_received=(
                float(amt_rec)
                if isinstance(amt_rec, (int, float)) and not isinstance(amt_rec, bool)
                else None
            ),
            change_due=(
                float(chg_due)
                if isinstance(chg_due, (int, float)) and not isinstance(chg_due, bool)
                else None
            ),
            payment_status=pay_status,
        )
        return (
            jsonify({"sale": sale, "workspace": build_workspace_for_staff(staff)}),
            200,
        )
    except Exception as exc:
        return jsonify({"error": str(exc) or "Unable to record sale."}), 400


@app.post("/api/pos/sales/<sale_id>/settle")
@require_staff_session
def api_pos_settle_sale(sale_id: str) -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    staff = g.staff
    if staff["role"] not in ("attendant", "owner"):
        return (
            jsonify({"error": "Only shop attendants or owner can settle orders."}),
            403,
        )

    pay_method = body.get("paymentMethod")
    if pay_method not in ("cash", "mpesa", "card", "credit"):
        return jsonify({"error": "Invalid payment method."}), 400

    amt_rec = body.get("amountReceived")
    chg_due = body.get("changeDue")
    try:
        settle_sale_in_store(
            sale_id=sale_id,
            payment_method=pay_method,
            mpesa_ref=(
                body.get("mpesaRef") if isinstance(body.get("mpesaRef"), str) else ""
            ),
            amount_received=(
                float(amt_rec)
                if isinstance(amt_rec, (int, float)) and not isinstance(amt_rec, bool)
                else None
            ),
            change_due=(
                float(chg_due)
                if isinstance(chg_due, (int, float)) and not isinstance(chg_due, bool)
                else None
            ),
            settled_by_uid=staff["uid"],
            settled_by_name=staff["displayName"],
        )
        return jsonify({"workspace": build_workspace_for_staff(staff)}), 200
    except Exception as exc:
        return jsonify({"error": str(exc) or "Unable to settle sale."}), 400


@app.post("/api/pos/sales/<sale_id>/cancel")
@require_staff_session
def api_pos_cancel_sale(sale_id: str) -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    staff = g.staff
    if staff["role"] not in ("attendant", "owner"):
        return (
            jsonify({"error": "Only shop attendants or owner can cancel orders."}),
            403,
        )

    cancel_reason = body.get("cancelReason")
    if not isinstance(cancel_reason, str):
        return jsonify({"error": "Cancellation reason is required."}), 400
    try:
        cancel_sale_in_store(
            sale_id=sale_id,
            cancel_reason=cancel_reason,
            cancelled_by_uid=staff["uid"],
            cancelled_by_name=staff["displayName"],
        )
        return jsonify({"workspace": build_workspace_for_staff(staff)}), 200
    except Exception as exc:
        return jsonify({"error": str(exc) or "Unable to cancel sale."}), 400


@app.post("/api/pos/repairs")
@require_staff_session
def api_pos_create_repair() -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    staff = g.staff
    required_strs = (
        "locationId",
        "customerName",
        "customerPhone",
        "deviceBrand",
        "deviceModel",
        "issueDescription",
    )
    if not all(isinstance(body.get(k), str) for k in required_strs):
        return jsonify({"error": "Missing required repair intake details."}), 400
    loc_id = body["locationId"].strip()
    cust_name = body["customerName"].strip()
    cust_phone = body["customerPhone"].strip()
    dev_brand = body["deviceBrand"].strip()
    dev_model = body["deviceModel"].strip()
    issue_desc = body["issueDescription"].strip()
    if not loc_id or not re.fullmatch(r"[a-zA-Z0-9_\-]{1,128}", loc_id):
        return jsonify({"error": "Invalid branch location."}), 400
    if len(cust_name) < 1 or len(cust_name) > 100:
        return jsonify({"error": "Customer name is required (max 100 characters)."}), 400
    if len(cust_phone) < 5 or len(cust_phone) > 30:
        return jsonify({"error": "Customer phone number must be between 5 and 30 characters."}), 400
    if len(dev_brand) < 1 or len(dev_brand) > 60:
        return jsonify({"error": "Device brand is required (max 60 characters)."}), 400
    if len(dev_model) < 1 or len(dev_model) > 80:
        return jsonify({"error": "Device model is required (max 80 characters)."}), 400
    if len(issue_desc) < 3 or len(issue_desc) > 400:
        return jsonify({"error": "Issue description must be between 3 and 400 characters."}), 400
    try:
        est_cost = float(body.get("estimatedCost") or 0)
        if est_cost < 0:
            return jsonify({"error": "Estimated cost cannot be negative."}), 400
    except (TypeError, ValueError):
        return jsonify({"error": "Estimated cost must be a valid number."}), 400
    try:
        repair = create_repair_in_store(
            location_id=loc_id,
            customer_name=body["customerName"],
            customer_phone=body["customerPhone"],
            device_brand=body["deviceBrand"],
            device_model=body["deviceModel"],
            imei_or_serial=(
                body.get("imeiOrSerial")
                if isinstance(body.get("imeiOrSerial"), str)
                else ""
            ),
            issue_description=body["issueDescription"],
            estimated_cost=est_cost,
            assigned_technician_uid=(
                body.get("assignedTechnicianUid")
                if isinstance(body.get("assignedTechnicianUid"), str)
                else ""
            ),
            assigned_technician_name=(
                body.get("assignedTechnicianName")
                if isinstance(body.get("assignedTechnicianName"), str)
                else "Unassigned"
            ),
            created_by_uid=staff["uid"],
        )
        return (
            jsonify({"repair": repair, "workspace": build_workspace_for_staff(staff)}),
            200,
        )
    except Exception as exc:
        return jsonify({"error": str(exc) or "Unable to create repair ticket."}), 400


@app.patch("/api/pos/repairs/<repair_id>")
@require_staff_session
def api_pos_update_repair(repair_id: str) -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    staff = g.staff
    updates = body.get("updates")
    if not isinstance(updates, dict):
        return jsonify({"error": "Invalid repair update payload."}), 400
    try:
        update_repair_in_store(
            repair_id=repair_id,
            actor_uid=staff["uid"],
            actor_role=staff["role"],
            updates=updates,
        )
        return jsonify({"workspace": build_workspace_for_staff(staff)}), 200
    except Exception as exc:
        return jsonify({"error": str(exc) or "Unable to update repair."}), 400


@app.post("/api/pos/repairs/<repair_id>/parts")
@require_staff_session
def api_pos_consume_repair_part(repair_id: str) -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    staff = g.staff
    if staff["role"] not in ("technician", "owner"):
        return (
            jsonify({"error": "Only technicians or owner can deduct repair spare parts."}),
            403,
        )

    inv_id = body.get("inventoryId")
    if not isinstance(inv_id, str):
        return jsonify({"error": "Missing spare part inventory item."}), 400
    try:
        qty = float(body.get("quantity") or 0)
    except (TypeError, ValueError):
        qty = 0.0
    try:
        consume_repair_part_in_store(
            repair_id=repair_id,
            inventory_id=inv_id,
            quantity=qty,
            staff_uid=staff["uid"],
            staff_name=staff["displayName"],
            staff_role=staff["role"],
        )
        return jsonify({"workspace": build_workspace_for_staff(staff)}), 200
    except Exception as exc:
        return jsonify({"error": str(exc) or "Unable to deduct spare part."}), 400


# ---------------------------------------------------------------------------
# Owner Sync Routes
# ---------------------------------------------------------------------------


@app.post("/api/pos/sync-snapshot")
@require_owner_auth
def api_pos_sync_snapshot() -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    apply_owner_snapshot(body)
    return (
        jsonify({"ok": True, "pendingCount": len(get_store_state()["pendingSync"])}),
        200,
    )


@app.post("/api/pos/staff-sync")
@require_owner_auth
def api_pos_staff_sync() -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    action = body.get("action")
    if action not in ("upsert", "toggle_active", "update_password", "remove"):
        return jsonify({"error": "Invalid staff sync payload."}), 400
    upsert_staff_in_store(
        action=action,
        directory_entry=body.get("directoryEntry"),
        roster_member=body.get("rosterMember"),
        email=body.get("email") if isinstance(body.get("email"), str) else None,
        active=body.get("active") if isinstance(body.get("active"), bool) else None,
        password_hash=(
            body.get("passwordHash")
            if isinstance(body.get("passwordHash"), str)
            else None
        ),
    )
    return jsonify({"ok": True}), 200


@app.get("/api/pos/pending-sync")
@require_owner_auth
def api_pos_pending_sync() -> tuple[Response, int]:
    return jsonify({"ops": get_store_state()["pendingSync"]}), 200


@app.post("/api/pos/ack-sync")
@require_owner_auth
def api_pos_ack_sync() -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    raw_ids = body.get("syncIds")
    sync_ids = (
        [s for s in raw_ids if isinstance(s, str)] if isinstance(raw_ids, list) else []
    )
    acknowledge_pending_sync(sync_ids)
    return jsonify({"ok": True}), 200


# ---------------------------------------------------------------------------
# Product Photo Routes
# ---------------------------------------------------------------------------


@app.post("/api/products/photo")
@require_owner_auth
def api_products_photo_upload() -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    data_url = body.get("dataUrl")
    if (
        not isinstance(data_url, str)
        or len(data_url) < 30
        or len(data_url) > 2_200_000
    ):
        return jsonify({"error": "Invalid or oversized product image."}), 400

    match = re.fullmatch(
        r"data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)", data_url
    )
    if not match:
        return (
            jsonify({"error": "Photo must be a valid JPEG, PNG, or WebP image."}),
            400,
        )

    mime_subtype = match.group(1)
    ext = "jpg" if mime_subtype == "jpeg" else mime_subtype
    try:
        raw_bytes = base64.b64decode(match.group(2), validate=True)
    except Exception:
        return jsonify({"error": "Invalid base64 image encoding."}), 400

    if len(raw_bytes) == 0 or len(raw_bytes) > 1_500_000:
        return jsonify({"error": "Product photo must be under 1.5 MB."}), 400

    try:
        PHOTOS_DIR.mkdir(parents=True, exist_ok=True)
        ts_b36 = format(int(time.time() * 1000), "x")
        filename = f"prod_{ts_b36}_{secrets.token_hex(4)}.{ext}"
        target_path = (PHOTOS_DIR / filename).resolve()
        photos_resolved = PHOTOS_DIR.resolve()
        if not str(target_path).startswith(str(photos_resolved) + os.sep):
            return jsonify({"error": "Invalid file destination."}), 400
        target_path.write_bytes(raw_bytes)
        return jsonify({"photoUrl": f"/api/products/photo/{filename}"}), 200
    except Exception:
        return jsonify({"error": "Unable to save product photo."}), 500


@app.get("/api/products/photo/<filename>")
def api_products_photo_get(filename: str) -> Response:
    if not re.fullmatch(r"[a-zA-Z0-9_\-]+\.(jpg|png|webp)", filename):
        return Response(status=400)
    target_path = (PHOTOS_DIR / filename).resolve()
    photos_resolved = PHOTOS_DIR.resolve()
    if (
        not str(target_path).startswith(str(photos_resolved) + os.sep)
        or not target_path.exists()
    ):
        return Response(status=404)
    ext = target_path.suffix.lower()
    content_type = (
        "image/png"
        if ext == ".png"
        else "image/webp"
        if ext == ".webp"
        else "image/jpeg"
    )
    data = target_path.read_bytes()
    resp = make_response(data, 200)
    resp.headers["Content-Type"] = content_type
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return resp


# ---------------------------------------------------------------------------
# M-Pesa Daraja Routes
# ---------------------------------------------------------------------------


@app.get("/api/mpesa/status")
@require_pos_operator_auth
def api_mpesa_status() -> tuple[Response, int]:
    operator = g.operator
    cfg = get_mpesa_config()
    recent = (
        [
            {k: v for k, v in tx.items() if k != "callbackToken"}
            for tx in list_recent_mpesa_transactions(25)
        ]
        if operator["role"] == "owner"
        else []
    )
    return (
        jsonify(
            {
                "configured": cfg["configured"],
                "env": cfg["env"],
                "transactionType": cfg["transactionType"],
                "shortcodeMasked": cfg["shortcodeMasked"],
                "missingFields": cfg["missingFields"] if operator["role"] == "owner" else [],
                "recentTransactions": recent,
            }
        ),
        200,
    )


@app.post("/api/mpesa/stk-push")
@require_pos_operator_auth
def api_mpesa_stk_push() -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    operator = g.operator
    cfg = get_mpesa_config()
    if not cfg["configured"]:
        return (
            jsonify(
                {
                    "code": "mpesa_not_configured",
                    "error": (
                        "M-Pesa Daraja API credentials are not configured yet. Ask Mr. Ndei to add "
                        "MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET, MPESA_SHORTCODE, and MPESA_PASSKEY "
                        "in Settings → Secrets, or enter the M-Pesa confirmation code manually."
                    ),
                }
            ),
            503,
        )

    phone = body.get("phone")
    amount = body.get("amount")
    if (
        not isinstance(phone, str)
        or isinstance(amount, bool)
        or not isinstance(amount, (int, float))
    ):
        return (
            jsonify(
                {
                    "error": "Customer M-Pesa phone number and payment amount are required."
                }
            ),
            400,
        )

    rounded_amount = round(float(amount))
    if rounded_amount < 1 or rounded_amount > 500_000:
        return (
            jsonify(
                {
                    "error": "M-Pesa STK Push amount must be between KES 1 and KES 500,000."
                }
            ),
            400,
        )

    try:
        normalized_phone = normalize_kenyan_mpesa_phone(phone)
    except Exception as exc:
        return jsonify({"error": str(exc) or "Invalid phone number."}), 400

    raw_ctx = body.get("contextType")
    context_type = (
        raw_ctx if raw_ctx in ("credit_settle", "repair_settle") else "sale"
    )
    raw_acc_ref = body.get("accountReference")
    account_reference = (
        raw_acc_ref.strip()[:20]
        if isinstance(raw_acc_ref, str) and raw_acc_ref.strip()
        else "NdeiMobile"
    )
    raw_desc = body.get("transactionDesc")
    transaction_desc = (
        raw_desc.strip()[:30]
        if isinstance(raw_desc, str) and raw_desc.strip()
        else "Ndei POS Pay"
    )

    callback_token = secrets.token_hex(16)
    host_header = str(
        request.headers.get("X-Forwarded-Host") or request.headers.get("Host") or ""
    )
    callback_url = build_callback_url(callback_token, host_header)

    try:
        result = initiate_daraja_stk_push(
            config=cfg,
            phone=normalized_phone,
            amount=rounded_amount,
            account_reference=account_reference,
            transaction_desc=transaction_desc,
            callback_url=callback_url,
        )
        now_ms = int(time.time() * 1000)
        tx_record = {
            "id": make_server_id("mpesa"),
            "checkoutRequestId": result["checkoutRequestId"],
            "merchantRequestId": result["merchantRequestId"],
            "callbackToken": callback_token,
            "phone": normalized_phone,
            "amount": rounded_amount,
            "accountReference": account_reference,
            "transactionDesc": transaction_desc,
            "contextType": context_type,
            "referenceId": (
                body.get("referenceId")[:128]
                if isinstance(body.get("referenceId"), str)
                else None
            ),
            "initiatedByUid": operator["uid"],
            "initiatedByName": operator["displayName"],
            "status": "pending",
            "resultDesc": result["customerMessage"],
            "createdAt": now_ms,
            "updatedAt": now_ms,
        }
        create_mpesa_transaction_in_store(tx_record)
        return (
            jsonify(
                {
                    "checkoutRequestId": tx_record["checkoutRequestId"],
                    "merchantRequestId": tx_record["merchantRequestId"],
                    "phone": tx_record["phone"],
                    "amount": tx_record["amount"],
                    "status": tx_record["status"],
                    "customerMessage": result["customerMessage"],
                }
            ),
            200,
        )
    except Exception as exc:
        return (
            jsonify(
                {
                    "error": str(exc)
                    or "Unable to reach Safaricom M-Pesa. Check connection or enter M-Pesa code manually."
                }
            ),
            502,
        )


@app.get("/api/mpesa/stk-status/<checkout_request_id>")
@require_pos_operator_auth
def api_mpesa_stk_status(checkout_request_id: str) -> tuple[Response, int]:
    checkout_request_id = checkout_request_id.strip()
    if not checkout_request_id or len(checkout_request_id) > 120:
        return jsonify({"error": "Invalid CheckoutRequestID."}), 400

    tx = find_mpesa_transaction_by_checkout_id(checkout_request_id)
    if not tx:
        return jsonify({"error": "M-Pesa checkout request not found."}), 404

    if tx["status"] != "pending":
        return (
            jsonify(
                {
                    "checkoutRequestId": tx["checkoutRequestId"],
                    "status": tx["status"],
                    "phone": tx["phone"],
                    "amount": tx["amount"],
                    "mpesaReceiptNumber": tx.get("mpesaReceiptNumber") or "",
                    "resultCode": tx.get("resultCode"),
                    "resultDesc": tx.get("resultDesc") or "",
                }
            ),
            200,
        )

    cfg = get_mpesa_config()
    if not cfg["configured"]:
        return (
            jsonify(
                {
                    "checkoutRequestId": tx["checkoutRequestId"],
                    "status": tx["status"],
                    "phone": tx["phone"],
                    "amount": tx["amount"],
                    "mpesaReceiptNumber": "",
                    "resultDesc": tx.get("resultDesc")
                    or "Waiting for M-Pesa confirmation...",
                }
            ),
            200,
        )

    try:
        query_result = query_daraja_stk_status(cfg, checkout_request_id)
        if query_result["status"] != "pending":
            fallback_receipt = (
                f"MPESA-{checkout_request_id[-8:].upper()}"
                if query_result["status"] == "paid"
                and not tx.get("mpesaReceiptNumber")
                else tx.get("mpesaReceiptNumber")
            )
            updated = update_mpesa_transaction_in_store(
                checkout_request_id,
                {
                    "status": query_result["status"],
                    "resultCode": query_result.get("resultCode"),
                    "resultDesc": query_result.get("resultDesc"),
                    "mpesaReceiptNumber": fallback_receipt,
                },
            )
            return (
                jsonify(
                    {
                        "checkoutRequestId": checkout_request_id,
                        "status": (
                            updated["status"] if updated else query_result["status"]
                        ),
                        "phone": tx["phone"],
                        "amount": tx["amount"],
                        "mpesaReceiptNumber": (
                            updated.get("mpesaReceiptNumber", "") if updated else ""
                        ),
                        "resultCode": query_result.get("resultCode"),
                        "resultDesc": query_result.get("resultDesc") or "",
                    }
                ),
                200,
            )

        return (
            jsonify(
                {
                    "checkoutRequestId": checkout_request_id,
                    "status": "pending",
                    "phone": tx["phone"],
                    "amount": tx["amount"],
                    "mpesaReceiptNumber": "",
                    "resultDesc": query_result.get("resultDesc")
                    or "Waiting for customer to enter M-Pesa PIN...",
                }
            ),
            200,
        )
    except Exception:
        return (
            jsonify(
                {
                    "checkoutRequestId": checkout_request_id,
                    "status": tx["status"],
                    "phone": tx["phone"],
                    "amount": tx["amount"],
                    "mpesaReceiptNumber": tx.get("mpesaReceiptNumber") or "",
                    "resultDesc": "Checking M-Pesa status...",
                }
            ),
            200,
        )


@app.post("/api/mpesa/callback")
def api_mpesa_callback() -> tuple[Response, int]:
    body, err = _parse_json_dict()
    if err is not None:
        return err
    assert body is not None

    provided_token = request.args.get("token", "")

    stk_cb = (body.get("Body") or {}).get("stkCallback") or {}
    if not isinstance(stk_cb, dict):
        stk_cb = {}
    checkout_request_id = stk_cb.get("CheckoutRequestID")
    if not isinstance(checkout_request_id, str) or not checkout_request_id:
        return (
            jsonify({"ResultCode": 1, "ResultDesc": "Missing CheckoutRequestID"}),
            400,
        )

    tx = find_mpesa_transaction_by_checkout_id(checkout_request_id)
    if not tx or not verify_callback_token_equal(
        str(tx.get("callbackToken", "")), provided_token
    ):
        return (
            jsonify({"ResultCode": 1, "ResultDesc": "Unauthorized callback"}),
            403,
        )

    raw_res_code = stk_cb.get("ResultCode")
    try:
        result_code = int(raw_res_code) if raw_res_code is not None else None
    except (TypeError, ValueError):
        result_code = None

    raw_desc = stk_cb.get("ResultDesc")
    result_desc = raw_desc[:240] if isinstance(raw_desc, str) else "Callback received"

    if result_code == 0:
        meta = stk_cb.get("CallbackMetadata") or {}
        items = meta.get("Item") if isinstance(meta, dict) else []
        if not isinstance(items, list):
            items = []
        receipt = ""
        paid_amount = 0.0
        tx_date = ""
        for item in items:
            if not isinstance(item, dict):
                continue
            name = item.get("Name")
            val = item.get("Value")
            if name == "MpesaReceiptNumber" and isinstance(val, str):
                receipt = val.strip()[:40]
            elif name == "Amount" and val is not None:
                try:
                    paid_amount = float(val)
                except (TypeError, ValueError):
                    paid_amount = 0.0
            elif name == "TransactionDate" and val is not None:
                tx_date = str(val)[:30]

        if paid_amount > 0 and paid_amount < float(tx["amount"]):
            update_mpesa_transaction_in_store(
                checkout_request_id,
                {
                    "status": "failed",
                    "resultCode": result_code,
                    "resultDesc": (
                        f"Paid amount (KES {paid_amount:g}) is less than billed total (KES {tx['amount']})."
                    ),
                    "mpesaReceiptNumber": receipt,
                    "transactionDate": tx_date,
                },
            )
        else:
            update_mpesa_transaction_in_store(
                checkout_request_id,
                {
                    "status": "paid",
                    "resultCode": 0,
                    "resultDesc": result_desc,
                    "mpesaReceiptNumber": (
                        receipt or f"MPESA-{checkout_request_id[-8:].upper()}"
                    ),
                    "transactionDate": tx_date,
                },
            )
    elif result_code == 1032:
        update_mpesa_transaction_in_store(
            checkout_request_id,
            {
                "status": "cancelled",
                "resultCode": result_code,
                "resultDesc": "Customer cancelled the M-Pesa PIN prompt on their phone.",
            },
        )
    else:
        update_mpesa_transaction_in_store(
            checkout_request_id,
            {
                "status": "failed",
                "resultCode": result_code,
                "resultDesc": result_desc,
            },
        )

    return jsonify({"ResultCode": 0, "ResultDesc": "Accepted"}), 200


@app.route(
    "/api/<path:_subpath>",
    methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
def api_not_found(_subpath: str) -> tuple[Response, int]:
    return jsonify({"error": f"API route not found: {request.path}"}), 404


# ---------------------------------------------------------------------------
# Vite Dev Proxy & Production Static Frontend Serving
# ---------------------------------------------------------------------------


def _start_vite_subprocess() -> None:
    global _vite_proc
    vite_bin = ROOT_DIR / "node_modules" / ".bin" / "vite"
    cmd = [str(vite_bin)] if vite_bin.exists() else ["npx", "vite"]
    cmd.extend(
        [
            "--port",
            str(VITE_INTERNAL_PORT),
            "--host",
            VITE_INTERNAL_HOST,
            "--strictPort",
        ]
    )
    env = os.environ.copy()
    _vite_proc = subprocess.Popen(cmd, cwd=str(ROOT_DIR), env=env)


def _stop_vite_subprocess() -> None:
    global _vite_proc
    proc = _vite_proc
    if proc is None:
        return
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
    _vite_proc = None


def _proxy_to_vite() -> Response | tuple[Response, int]:
    body = request.get_data() if request.method not in ("GET", "HEAD") else None
    target_path = request.full_path
    if target_path.endswith("?"):
        target_path = target_path[:-1]

    hop_by_hop = {
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailers",
        "transfer-encoding",
        "upgrade",
        "host",
        "accept-encoding",
        "content-length",
    }
    forward_headers: dict[str, str] = {
        key: val
        for key, val in request.headers.items()
        if key.lower() not in hop_by_hop
    }
    forward_headers["Host"] = f"{VITE_INTERNAL_HOST}:{VITE_INTERNAL_PORT}"

    last_err: Exception | None = None
    for attempt in range(25):
        conn: http.client.HTTPConnection | None = None
        try:
            conn = http.client.HTTPConnection(
                VITE_INTERNAL_HOST, VITE_INTERNAL_PORT, timeout=15
            )
            conn.request(request.method, target_path, body=body, headers=forward_headers)
            resp = conn.getresponse()
            resp_body = resp.read()
            flask_resp = Response(
                b"" if request.method == "HEAD" else resp_body,
                status=resp.status,
            )
            for h_key, h_val in resp.getheaders():
                if h_key.lower() in (
                    "transfer-encoding",
                    "connection",
                    "keep-alive",
                    "content-length",
                ):
                    continue
                flask_resp.headers[h_key] = h_val
            return flask_resp
        except (ConnectionRefusedError, OSError) as exc:
            last_err = exc
            if attempt < 24:
                time.sleep(0.15)
        finally:
            if conn is not None:
                conn.close()

    return (
        jsonify(
            {
                "error": f"Frontend dev server is starting up ({last_err}). Please refresh."
            }
        ),
        502,
    )


def _serve_prod_static(clean_path: str) -> Response | tuple[Response, int]:
    if not DIST_DIR.exists():
        return (
            jsonify({"error": "Production build directory dist/ not found."}),
            500,
        )

    rel = clean_path.lstrip("/")
    dist_resolved = DIST_DIR.resolve()
    candidate = (
        (dist_resolved / rel).resolve()
        if rel
        else (dist_resolved / "index.html").resolve()
    )
    if candidate != dist_resolved and not str(candidate).startswith(
        str(dist_resolved) + os.sep
    ):
        return Response(status=403)

    if not candidate.exists() or candidate.is_dir():
        candidate = (dist_resolved / "index.html").resolve()

    data = candidate.read_bytes()
    ctype, _ = mimetypes.guess_type(str(candidate))
    return Response(
        b"" if request.method == "HEAD" else data,
        status=200,
        mimetype=ctype or "application/octet-stream",
    )


@app.route(
    "/",
    defaults={"subpath": ""},
    methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
@app.route(
    "/<path:subpath>",
    methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
def serve_frontend(subpath: str) -> Response | tuple[Response, int]:
    if request.path.startswith("/api/"):
        return jsonify({"error": f"API route not found: {request.path}"}), 404
    if IS_PROD:
        return _serve_prod_static(f"/{subpath}" if subpath else "/")
    return _proxy_to_vite()


def main() -> None:
    if not IS_PROD:
        _start_vite_subprocess()
        atexit.register(_stop_vite_subprocess)

        def _handle_sig(_signum: int, _frame: Any) -> None:
            _stop_vite_subprocess()
            sys.exit(0)

        signal.signal(signal.SIGTERM, _handle_sig)
        signal.signal(signal.SIGINT, _handle_sig)

    print(
        f"Ndei Mobile POS Flask API server listening on http://0.0.0.0:{PORT}",
        flush=True,
    )
    try:
        app.run(
            host="0.0.0.0",
            port=PORT,
            debug=False,
            use_reloader=False,
            threaded=True,
        )
    finally:
        _stop_vite_subprocess()


if __name__ == "__main__":
    main()
