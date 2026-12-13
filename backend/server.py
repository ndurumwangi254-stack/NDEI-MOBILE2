from __future__ import annotations

import atexit
import base64
import hashlib
import hmac
import http.client
import json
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
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parent
ROOT_DIR = BACKEND_DIR.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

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
    get_store_state,
    list_recent_mpesa_transactions,
    make_server_id,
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

_vite_proc: subprocess.Popen[bytes] | None = None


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


def _start_vite_subprocess() -> None:
    global _vite_proc
    vite_bin = ROOT_DIR / "node_modules" / ".bin" / "vite"
    cmd = (
        [str(vite_bin)]
        if vite_bin.exists()
        else ["npx", "vite"]
    )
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


class PosRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:
        # Suppress noisy per-asset HTTP logs in dev
        pass

    def _client_ip(self) -> str:
        xff = self.headers.get("X-Forwarded-For")
        if xff:
            return xff.split(",")[0].strip() or "unknown"
        return self.client_address[0] if self.client_address else "unknown"

    def _send_json(self, status_code: int, payload: Any) -> None:
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _send_bytes(
        self,
        status_code: int,
        content_type: str,
        body: bytes,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        self.send_response(status_code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _read_json_body(self, max_bytes: int = 2_500_000) -> Any:
        raw_len = self.headers.get("Content-Length")
        if not raw_len:
            return {}
        try:
            length = int(raw_len)
        except ValueError:
            raise ValueError("Invalid Content-Length.")
        if length <= 0:
            return {}
        if length > max_bytes:
            raise OverflowError("Request body exceeds maximum size.")
        raw = self.rfile.read(length)
        if not raw:
            return {}
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            raise ValueError("Invalid JSON request body.")

    def _require_staff_session(self) -> dict[str, Any] | None:
        auth_header = self.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            self._send_json(401, {"error": "Missing staff session token."})
            return None
        token = auth_header[len("Bearer ") :].strip()
        claims = verify_staff_token(token)
        if not claims:
            self._send_json(
                401, {"error": "Staff session expired or invalid. Please sign in again."}
            )
            return None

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
            self._send_json(
                401,
                {"error": "This staff account was suspended or removed by Mr. Ndei."},
            )
            return None

        return {
            **claims,
            "role": dir_entry.get("role", claims["role"]),
            "locationId": dir_entry.get("locationId") or claims.get("locationId", ""),
            "displayName": dir_entry.get("fullName") or claims.get("displayName", ""),
        }

    def _require_owner_auth(self) -> str | None:
        auth_header = self.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            self._send_json(401, {"error": "Missing owner authorization token."})
            return None
        id_token = auth_header[len("Bearer ") :].strip()
        try:
            decoded = verify_firebase_id_token(id_token, FIREBASE_PROJECT_ID)
            email = str(decoded.get("email") or "").strip().lower()
            if not email or not decoded.get("email_verified"):
                self._send_json(
                    403, {"error": "Verified Google email required for owner sync."}
                )
                return None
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
                self._send_json(
                    403, {"error": "Only the shop owner can authorize this sync."}
                )
                return None
            return email
        except Exception:
            self._send_json(
                401, {"error": "Invalid or expired owner authorization token."}
            )
            return None

    def _require_pos_operator_auth(self) -> dict[str, Any] | None:
        auth_header = self.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            self._send_json(
                401, {"error": "Authentication required to process POS payments."}
            )
            return None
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
                self._send_json(
                    401, {"error": "This staff account is inactive or removed."}
                )
                return None
            if dir_entry.get("role") not in ("attendant", "owner"):
                self._send_json(
                    403,
                    {"error": "Only attendants or the shop owner can manage M-Pesa payments."},
                )
                return None
            return {
                "uid": claims["uid"],
                "email": claims["email"],
                "displayName": dir_entry.get("fullName") or claims.get("displayName", ""),
                "role": dir_entry["role"],
            }

        # 2. Otherwise verify Firebase ID token (Owner or Google-authenticated staff)
        try:
            decoded = verify_firebase_id_token(token, FIREBASE_PROJECT_ID)
            email = str(decoded.get("email") or "").strip().lower()
            if not email:
                self._send_json(403, {"error": "Valid account email required."})
                return None
            store = get_store_state()
            dir_entry = next(
                (
                    m
                    for m in store["staffDirectory"]
                    if str(m.get("email", "")).lower() == email and m.get("active")
                ),
                None,
            )
            is_primary_owner = (
                email == PRIMARY_OWNER_EMAIL and bool(decoded.get("email_verified"))
            )
            if not is_primary_owner and (
                not dir_entry or dir_entry.get("role") not in ("owner", "attendant")
            ):
                self._send_json(
                    403,
                    {"error": "Only attendants or the shop owner can manage M-Pesa payments."},
                )
                return None
            return {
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
            self._send_json(
                401, {"error": "Session expired or unauthorized. Please sign in again."}
            )
            return None

    def _proxy_to_vite(self) -> None:
        raw_len = self.headers.get("Content-Length")
        body = self.rfile.read(int(raw_len)) if raw_len and int(raw_len) > 0 else None

        forward_headers: dict[str, str] = {}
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
        for key, val in self.headers.items():
            if key.lower() not in hop_by_hop:
                forward_headers[key] = val
        forward_headers["Host"] = f"{VITE_INTERNAL_HOST}:{VITE_INTERNAL_PORT}"

        last_err: Exception | None = None
        for attempt in range(25):
            conn: http.client.HTTPConnection | None = None
            try:
                conn = http.client.HTTPConnection(
                    VITE_INTERNAL_HOST, VITE_INTERNAL_PORT, timeout=15
                )
                conn.request(self.command, self.path, body=body, headers=forward_headers)
                resp = conn.getresponse()
                resp_body = resp.read()
                self.send_response(resp.status)
                for h_key, h_val in resp.getheaders():
                    if h_key.lower() in (
                        "transfer-encoding",
                        "connection",
                        "keep-alive",
                        "content-length",
                    ):
                        continue
                    self.send_header(h_key, h_val)
                self.send_header("Content-Length", str(len(resp_body)))
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(resp_body)
                return
            except (ConnectionRefusedError, OSError) as exc:
                last_err = exc
                if attempt < 24:
                    time.sleep(0.15)
            finally:
                if conn is not None:
                    conn.close()

        self._send_json(
            502,
            {"error": f"Frontend dev server is starting up ({last_err}). Please refresh."},
        )

    def _serve_prod_static(self, clean_path: str) -> None:
        if not DIST_DIR.exists():
            self._send_json(500, {"error": "Production build directory dist/ not found."})
            return

        rel = clean_path.lstrip("/")
        candidate = (DIST_DIR / rel).resolve() if rel else (DIST_DIR / "index.html").resolve()
        dist_resolved = DIST_DIR.resolve()
        if not str(candidate).startswith(str(dist_resolved)):
            self.send_error(403)
            return

        if not candidate.exists() or candidate.is_dir():
            candidate = (dist_resolved / "index.html").resolve()

        data = candidate.read_bytes()
        ctype, _ = mimetypes.guess_type(str(candidate))
        self._send_bytes(200, ctype or "application/octet-stream", data)

    def _handle_frontend_request(self, clean_path: str) -> None:
        if IS_PROD:
            self._serve_prod_static(clean_path)
        else:
            self._proxy_to_vite()

    def do_HEAD(self) -> None:
        self.do_GET()

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/api/health":
            self._send_json(200, {"ok": True})
            return

        if path == "/api/pos/workspace":
            staff = self._require_staff_session()
            if not staff:
                return
            self._send_json(200, build_workspace_for_staff(staff))
            return

        if path == "/api/pos/pending-sync":
            owner = self._require_owner_auth()
            if not owner:
                return
            self._send_json(200, {"ops": get_store_state()["pendingSync"]})
            return

        if path.startswith("/api/products/photo/"):
            filename = urllib.parse.unquote(path[len("/api/products/photo/") :])
            if not re.fullmatch(r"[a-zA-Z0-9_\-]+\.(jpg|png|webp)", filename):
                self.send_response(400)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            target_path = (PHOTOS_DIR / filename).resolve()
            photos_resolved = PHOTOS_DIR.resolve()
            if (
                not str(target_path).startswith(str(photos_resolved) + os.sep)
                or not target_path.exists()
            ):
                self.send_response(404)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            ext = target_path.suffix.lower()
            content_type = (
                "image/png"
                if ext == ".png"
                else "image/webp"
                if ext == ".webp"
                else "image/jpeg"
            )
            data = target_path.read_bytes()
            self._send_bytes(
                200,
                content_type,
                data,
                {
                    "X-Content-Type-Options": "nosniff",
                    "Cache-Control": "public, max-age=31536000, immutable",
                },
            )
            return

        if path == "/api/mpesa/status":
            operator = self._require_pos_operator_auth()
            if not operator:
                return
            cfg = get_mpesa_config()
            recent = (
                [
                    {k: v for k, v in tx.items() if k != "callbackToken"}
                    for tx in list_recent_mpesa_transactions(25)
                ]
                if operator["role"] == "owner"
                else []
            )
            self._send_json(
                200,
                {
                    "configured": cfg["configured"],
                    "env": cfg["env"],
                    "transactionType": cfg["transactionType"],
                    "shortcodeMasked": cfg["shortcodeMasked"],
                    "missingFields": cfg["missingFields"] if operator["role"] == "owner" else [],
                    "recentTransactions": recent,
                },
            )
            return

        if path.startswith("/api/mpesa/stk-status/"):
            operator = self._require_pos_operator_auth()
            if not operator:
                return
            checkout_request_id = urllib.parse.unquote(
                path[len("/api/mpesa/stk-status/") :]
            ).strip()
            if not checkout_request_id or len(checkout_request_id) > 120:
                self._send_json(400, {"error": "Invalid CheckoutRequestID."})
                return

            tx = find_mpesa_transaction_by_checkout_id(checkout_request_id)
            if not tx:
                self._send_json(404, {"error": "M-Pesa checkout request not found."})
                return

            if tx["status"] != "pending":
                self._send_json(
                    200,
                    {
                        "checkoutRequestId": tx["checkoutRequestId"],
                        "status": tx["status"],
                        "phone": tx["phone"],
                        "amount": tx["amount"],
                        "mpesaReceiptNumber": tx.get("mpesaReceiptNumber") or "",
                        "resultCode": tx.get("resultCode"),
                        "resultDesc": tx.get("resultDesc") or "",
                    },
                )
                return

            cfg = get_mpesa_config()
            if not cfg["configured"]:
                self._send_json(
                    200,
                    {
                        "checkoutRequestId": tx["checkoutRequestId"],
                        "status": tx["status"],
                        "phone": tx["phone"],
                        "amount": tx["amount"],
                        "mpesaReceiptNumber": "",
                        "resultDesc": tx.get("resultDesc")
                        or "Waiting for M-Pesa confirmation...",
                    },
                )
                return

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
                    self._send_json(
                        200,
                        {
                            "checkoutRequestId": checkout_request_id,
                            "status": updated["status"] if updated else query_result["status"],
                            "phone": tx["phone"],
                            "amount": tx["amount"],
                            "mpesaReceiptNumber": (
                                updated.get("mpesaReceiptNumber", "") if updated else ""
                            ),
                            "resultCode": query_result.get("resultCode"),
                            "resultDesc": query_result.get("resultDesc") or "",
                        },
                    )
                    return

                self._send_json(
                    200,
                    {
                        "checkoutRequestId": checkout_request_id,
                        "status": "pending",
                        "phone": tx["phone"],
                        "amount": tx["amount"],
                        "mpesaReceiptNumber": "",
                        "resultDesc": query_result.get("resultDesc")
                        or "Waiting for customer to enter M-Pesa PIN...",
                    },
                )
                return
            except Exception:
                self._send_json(
                    200,
                    {
                        "checkoutRequestId": checkout_request_id,
                        "status": tx["status"],
                        "phone": tx["phone"],
                        "amount": tx["amount"],
                        "mpesaReceiptNumber": tx.get("mpesaReceiptNumber") or "",
                        "resultDesc": "Checking M-Pesa status...",
                    },
                )
                return

        if path.startswith("/api/"):
            self._send_json(404, {"error": f"API route not found: {path}"})
            return

        self._handle_frontend_request(path)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        try:
            body = self._read_json_body()
        except OverflowError:
            self._send_json(413, {"error": "Payload too large."})
            return
        except ValueError as exc:
            self._send_json(400, {"error": str(exc)})
            return

        if not isinstance(body, dict):
            body = {}

        if path == "/api/staff-credentials/hash":
            password = body.get("password")
            if not isinstance(password, str) or len(password) < 6 or len(password) > 128:
                self._send_json(
                    400, {"error": "Password must be between 6 and 128 characters."}
                )
                return
            try:
                self._send_json(200, {"passwordHash": hash_password_scrypt(password)})
            except Exception:
                self._send_json(500, {"error": "Unable to hash staff password."})
            return

        if path == "/api/staff-credentials/verify":
            if not check_verify_rate_limit(self._client_ip()):
                self._send_json(
                    429,
                    {"error": "Too many login attempts. Wait a minute and try again."},
                )
                return
            password = body.get("password")
            password_hash = body.get("passwordHash")
            if (
                not isinstance(password, str)
                or len(password) == 0
                or len(password) > 128
                or not isinstance(password_hash, str)
                or len(password_hash) > 200
            ):
                self._send_json(
                    400, {"valid": False, "error": "Invalid credential payload."}
                )
                return
            try:
                self._send_json(
                    200, {"valid": verify_password_scrypt(password, password_hash)}
                )
            except Exception:
                self._send_json(
                    500, {"valid": False, "error": "Credential verification failed."}
                )
            return

        if path == "/api/auth/staff-login":
            if not check_verify_rate_limit(self._client_ip()):
                self._send_json(
                    429,
                    {"error": "Too many login attempts. Wait a minute and try again."},
                )
                return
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
                self._send_json(400, {"error": "Enter your username and password."})
                return

            store = get_store_state()
            if store["syncedAt"] == 0 and len(store["staffDirectory"]) == 0:
                self._send_json(
                    404,
                    {
                        "code": "store_not_synced",
                        "error": "Shop staff directory is not synced yet. Ask Mr. Ndei to sign in once on Owner Dashboard.",
                    },
                )
                return

            entry = find_staff_directory_member(login_identifier)
            if not entry:
                self._send_json(
                    401,
                    {
                        "error": "Invalid username or password. Check with Mr. Ndei for your login details."
                    },
                )
                return
            if not entry.get("active"):
                self._send_json(
                    403, {"error": "This staff account is suspended. Contact Mr. Ndei."}
                )
                return
            if entry.get("role") == "owner":
                self._send_json(
                    403, {"error": "Owner Oversight accounts must sign in with Google."}
                )
                return
            if not entry.get("passwordHash"):
                self._send_json(
                    400,
                    {
                        "code": "no_terminal_password",
                        "error": "No password has been set for this staff account. Ask Mr. Ndei to reset your password.",
                    },
                )
                return

            try:
                valid = verify_password_scrypt(password, str(entry["passwordHash"]))
                if not valid:
                    self._send_json(
                        401,
                        {
                            "error": "Invalid username or password. Check with Mr. Ndei for your login details."
                        },
                    )
                    return

                claims = {
                    "uid": entry.get("uid") or entry["email"],
                    "email": entry["email"],
                    "displayName": entry.get("fullName", ""),
                    "role": entry["role"],
                    "locationId": entry.get("locationId") or "karatina-main",
                    "exp": int(time.time() * 1000) + 12 * 60 * 60 * 1000,
                }
                token = sign_staff_token(claims)
                self._send_json(
                    200,
                    {
                        "token": token,
                        "workspace": build_workspace_for_staff(claims),
                    },
                )
            except Exception:
                self._send_json(500, {"error": "Credential verification failed."})
            return

        if path == "/api/pos/sales":
            staff = self._require_staff_session()
            if not staff:
                return
            if staff["role"] not in ("attendant", "owner"):
                self._send_json(
                    403, {"error": "Only shop attendants or owner can process POS sales."}
                )
                return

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
                self._send_json(400, {"error": "Invalid POS order payload."})
                return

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
                        body.get("mpesaRef")
                        if isinstance(body.get("mpesaRef"), str)
                        else ""
                    ),
                    amount_received=(
                        float(amt_rec)
                        if isinstance(amt_rec, (int, float))
                        and not isinstance(amt_rec, bool)
                        else None
                    ),
                    change_due=(
                        float(chg_due)
                        if isinstance(chg_due, (int, float))
                        and not isinstance(chg_due, bool)
                        else None
                    ),
                    payment_status=pay_status,
                )
                self._send_json(
                    200, {"sale": sale, "workspace": build_workspace_for_staff(staff)}
                )
            except Exception as exc:
                self._send_json(400, {"error": str(exc) or "Unable to record sale."})
            return

        settle_match = re.fullmatch(r"/api/pos/sales/([^/]+)/settle", path)
        if settle_match:
            staff = self._require_staff_session()
            if not staff:
                return
            if staff["role"] not in ("attendant", "owner"):
                self._send_json(
                    403, {"error": "Only shop attendants or owner can settle orders."}
                )
                return
            sale_id = urllib.parse.unquote(settle_match.group(1))
            pay_method = body.get("paymentMethod")
            if pay_method not in ("cash", "mpesa", "card", "credit"):
                self._send_json(400, {"error": "Invalid payment method."})
                return
            amt_rec = body.get("amountReceived")
            chg_due = body.get("changeDue")
            try:
                settle_sale_in_store(
                    sale_id=sale_id,
                    payment_method=pay_method,
                    mpesa_ref=(
                        body.get("mpesaRef")
                        if isinstance(body.get("mpesaRef"), str)
                        else ""
                    ),
                    amount_received=(
                        float(amt_rec)
                        if isinstance(amt_rec, (int, float))
                        and not isinstance(amt_rec, bool)
                        else None
                    ),
                    change_due=(
                        float(chg_due)
                        if isinstance(chg_due, (int, float))
                        and not isinstance(chg_due, bool)
                        else None
                    ),
                    settled_by_uid=staff["uid"],
                    settled_by_name=staff["displayName"],
                )
                self._send_json(200, {"workspace": build_workspace_for_staff(staff)})
            except Exception as exc:
                self._send_json(400, {"error": str(exc) or "Unable to settle sale."})
            return

        cancel_match = re.fullmatch(r"/api/pos/sales/([^/]+)/cancel", path)
        if cancel_match:
            staff = self._require_staff_session()
            if not staff:
                return
            if staff["role"] not in ("attendant", "owner"):
                self._send_json(
                    403, {"error": "Only shop attendants or owner can cancel orders."}
                )
                return
            sale_id = urllib.parse.unquote(cancel_match.group(1))
            cancel_reason = body.get("cancelReason")
            if not isinstance(cancel_reason, str):
                self._send_json(400, {"error": "Cancellation reason is required."})
                return
            try:
                cancel_sale_in_store(
                    sale_id=sale_id,
                    cancel_reason=cancel_reason,
                    cancelled_by_uid=staff["uid"],
                    cancelled_by_name=staff["displayName"],
                )
                self._send_json(200, {"workspace": build_workspace_for_staff(staff)})
            except Exception as exc:
                self._send_json(400, {"error": str(exc) or "Unable to cancel sale."})
            return

        if path == "/api/pos/repairs":
            staff = self._require_staff_session()
            if not staff:
                return
            required_strs = (
                "locationId",
                "customerName",
                "customerPhone",
                "deviceBrand",
                "deviceModel",
                "issueDescription",
            )
            if not all(isinstance(body.get(k), str) for k in required_strs):
                self._send_json(
                    400, {"error": "Missing required repair intake details."}
                )
                return
            try:
                est_cost = float(body.get("estimatedCost") or 0)
            except (TypeError, ValueError):
                est_cost = 0.0
            try:
                repair = create_repair_in_store(
                    location_id=body["locationId"],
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
                self._send_json(
                    200, {"repair": repair, "workspace": build_workspace_for_staff(staff)}
                )
            except Exception as exc:
                self._send_json(
                    400, {"error": str(exc) or "Unable to create repair ticket."}
                )
            return

        parts_match = re.fullmatch(r"/api/pos/repairs/([^/]+)/parts", path)
        if parts_match:
            staff = self._require_staff_session()
            if not staff:
                return
            if staff["role"] not in ("technician", "owner"):
                self._send_json(
                    403,
                    {"error": "Only technicians or owner can deduct repair spare parts."},
                )
                return
            repair_id = urllib.parse.unquote(parts_match.group(1))
            inv_id = body.get("inventoryId")
            if not isinstance(inv_id, str):
                self._send_json(400, {"error": "Missing spare part inventory item."})
                return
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
                self._send_json(200, {"workspace": build_workspace_for_staff(staff)})
            except Exception as exc:
                self._send_json(
                    400, {"error": str(exc) or "Unable to deduct spare part."}
                )
            return

        if path == "/api/pos/sync-snapshot":
            owner = self._require_owner_auth()
            if not owner:
                return
            apply_owner_snapshot(body)
            self._send_json(
                200, {"ok": True, "pendingCount": len(get_store_state()["pendingSync"])}
            )
            return

        if path == "/api/pos/staff-sync":
            owner = self._require_owner_auth()
            if not owner:
                return
            action = body.get("action")
            if action not in ("upsert", "toggle_active", "update_password", "remove"):
                self._send_json(400, {"error": "Invalid staff sync payload."})
                return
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
            self._send_json(200, {"ok": True})
            return

        if path == "/api/pos/ack-sync":
            owner = self._require_owner_auth()
            if not owner:
                return
            raw_ids = body.get("syncIds")
            sync_ids = (
                [s for s in raw_ids if isinstance(s, str)]
                if isinstance(raw_ids, list)
                else []
            )
            acknowledge_pending_sync(sync_ids)
            self._send_json(200, {"ok": True})
            return

        if path == "/api/products/photo":
            owner = self._require_owner_auth()
            if not owner:
                return
            data_url = body.get("dataUrl")
            if (
                not isinstance(data_url, str)
                or len(data_url) < 30
                or len(data_url) > 2_200_000
            ):
                self._send_json(400, {"error": "Invalid or oversized product image."})
                return

            match = re.fullmatch(
                r"data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)", data_url
            )
            if not match:
                self._send_json(
                    400, {"error": "Photo must be a valid JPEG, PNG, or WebP image."}
                )
                return

            mime_subtype = match.group(1)
            ext = "jpg" if mime_subtype == "jpeg" else mime_subtype
            try:
                raw_bytes = base64.b64decode(match.group(2), validate=True)
            except Exception:
                self._send_json(400, {"error": "Invalid base64 image encoding."})
                return

            if len(raw_bytes) == 0 or len(raw_bytes) > 1_500_000:
                self._send_json(400, {"error": "Product photo must be under 1.5 MB."})
                return

            try:
                PHOTOS_DIR.mkdir(parents=True, exist_ok=True)
                ts_b36 = format(int(time.time() * 1000), "x")
                filename = f"prod_{ts_b36}_{secrets.token_hex(4)}.{ext}"
                target_path = (PHOTOS_DIR / filename).resolve()
                photos_resolved = PHOTOS_DIR.resolve()
                if not str(target_path).startswith(str(photos_resolved) + os.sep):
                    self._send_json(400, {"error": "Invalid file destination."})
                    return
                target_path.write_bytes(raw_bytes)
                self._send_json(200, {"photoUrl": f"/api/products/photo/{filename}"})
            except Exception:
                self._send_json(500, {"error": "Unable to save product photo."})
            return

        if path == "/api/mpesa/stk-push":
            operator = self._require_pos_operator_auth()
            if not operator:
                return
            cfg = get_mpesa_config()
            if not cfg["configured"]:
                self._send_json(
                    503,
                    {
                        "code": "mpesa_not_configured",
                        "error": (
                            "M-Pesa Daraja API credentials are not configured yet. Ask Mr. Ndei to add "
                            "MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET, MPESA_SHORTCODE, and MPESA_PASSKEY "
                            "in Settings → Secrets, or enter the M-Pesa confirmation code manually."
                        ),
                    },
                )
                return

            phone = body.get("phone")
            amount = body.get("amount")
            if (
                not isinstance(phone, str)
                or isinstance(amount, bool)
                or not isinstance(amount, (int, float))
            ):
                self._send_json(
                    400,
                    {
                        "error": "Customer M-Pesa phone number and payment amount are required."
                    },
                )
                return

            rounded_amount = round(float(amount))
            if rounded_amount < 1 or rounded_amount > 500_000:
                self._send_json(
                    400,
                    {
                        "error": "M-Pesa STK Push amount must be between KES 1 and KES 500,000."
                    },
                )
                return

            try:
                normalized_phone = normalize_kenyan_mpesa_phone(phone)
            except Exception as exc:
                self._send_json(400, {"error": str(exc) or "Invalid phone number."})
                return

            raw_ctx = body.get("contextType")
            context_type = (
                raw_ctx
                if raw_ctx in ("credit_settle", "repair_settle")
                else "sale"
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
                self.headers.get("X-Forwarded-Host") or self.headers.get("Host") or ""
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
                self._send_json(
                    200,
                    {
                        "checkoutRequestId": tx_record["checkoutRequestId"],
                        "merchantRequestId": tx_record["merchantRequestId"],
                        "phone": tx_record["phone"],
                        "amount": tx_record["amount"],
                        "status": tx_record["status"],
                        "customerMessage": result["customerMessage"],
                    },
                )
            except Exception as exc:
                self._send_json(
                    502,
                    {
                        "error": str(exc)
                        or "Unable to reach Safaricom M-Pesa. Check connection or enter M-Pesa code manually."
                    },
                )
            return

        if path == "/api/mpesa/callback":
            query = urllib.parse.parse_qs(parsed.query)
            provided_token = (query.get("token") or [""])[0]

            stk_cb = ((body.get("Body") or {}).get("stkCallback") or {})
            if not isinstance(stk_cb, dict):
                stk_cb = {}
            checkout_request_id = stk_cb.get("CheckoutRequestID")
            if not isinstance(checkout_request_id, str) or not checkout_request_id:
                self._send_json(
                    400, {"ResultCode": 1, "ResultDesc": "Missing CheckoutRequestID"}
                )
                return

            tx = find_mpesa_transaction_by_checkout_id(checkout_request_id)
            if not tx or not verify_callback_token_equal(
                str(tx.get("callbackToken", "")), provided_token
            ):
                self._send_json(
                    403, {"ResultCode": 1, "ResultDesc": "Unauthorized callback"}
                )
                return

            raw_res_code = stk_cb.get("ResultCode")
            try:
                result_code = int(raw_res_code) if raw_res_code is not None else None
            except (TypeError, ValueError):
                result_code = None

            raw_desc = stk_cb.get("ResultDesc")
            result_desc = (
                raw_desc[:240] if isinstance(raw_desc, str) else "Callback received"
            )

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

            self._send_json(200, {"ResultCode": 0, "ResultDesc": "Accepted"})
            return

        self._send_json(404, {"error": f"API route not found: {path}"})

    def do_PATCH(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        try:
            body = self._read_json_body()
        except OverflowError:
            self._send_json(413, {"error": "Payload too large."})
            return
        except ValueError as exc:
            self._send_json(400, {"error": str(exc)})
            return

        if not isinstance(body, dict):
            body = {}

        rep_match = re.fullmatch(r"/api/pos/repairs/([^/]+)", path)
        if rep_match:
            staff = self._require_staff_session()
            if not staff:
                return
            repair_id = urllib.parse.unquote(rep_match.group(1))
            updates = body.get("updates")
            if not isinstance(updates, dict):
                self._send_json(400, {"error": "Invalid repair update payload."})
                return
            try:
                update_repair_in_store(
                    repair_id=repair_id,
                    actor_uid=staff["uid"],
                    actor_role=staff["role"],
                    updates=updates,
                )
                self._send_json(200, {"workspace": build_workspace_for_staff(staff)})
            except Exception as exc:
                self._send_json(400, {"error": str(exc) or "Unable to update repair."})
            return

        self._send_json(404, {"error": f"API route not found: {path}"})


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def main() -> None:
    if not IS_PROD:
        _start_vite_subprocess()
        atexit.register(_stop_vite_subprocess)

        def _handle_sig(_signum: int, _frame: Any) -> None:
            _stop_vite_subprocess()
            sys.exit(0)

        signal.signal(signal.SIGTERM, _handle_sig)
        signal.signal(signal.SIGINT, _handle_sig)

    server = ReusableThreadingHTTPServer(("0.0.0.0", PORT), PosRequestHandler)
    print(f"Ndei Mobile POS Python server listening on http://0.0.0.0:{PORT}", flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()
        _stop_vite_subprocess()


if __name__ == "__main__":
    main()
