from __future__ import annotations

import base64
import json
import os
import re
import subprocess
import tempfile
import threading
import time
import urllib.request
from typing import Any

GOOGLE_CERTS_URL = (
    "https://www.googleapis.com/robot/v1/metadata/x509/"
    "securetoken@system.gserviceaccount.com"
)

_certs_lock = threading.Lock()
_cached_certs: dict[str, str] = {}
_cached_pubkeys: dict[str, bytes] = {}
_certs_expires_at: float = 0.0


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def _extract_pubkey_pem(cert_pem: str) -> bytes:
    proc = subprocess.run(
        ["openssl", "x509", "-pubkey", "-noout"],
        input=cert_pem.encode("utf-8"),
        capture_output=True,
        check=True,
        timeout=5,
    )
    return proc.stdout


def _get_public_key_for_kid(kid: str) -> bytes | None:
    global _cached_certs, _cached_pubkeys, _certs_expires_at
    now = time.time()
    with _certs_lock:
        if now < _certs_expires_at and kid in _cached_pubkeys:
            return _cached_pubkeys[kid]

    req = urllib.request.Request(GOOGLE_CERTS_URL, method="GET")
    with urllib.request.urlopen(req, timeout=10) as resp:
        raw = resp.read().decode("utf-8")
        cache_ctrl = resp.headers.get("Cache-Control", "")
        max_age_match = re.search(r"max-age=(\d+)", cache_ctrl)
        ttl = int(max_age_match.group(1)) if max_age_match else 3600
        certs = json.loads(raw)

    pubkeys: dict[str, bytes] = {}
    if isinstance(certs, dict):
        for cert_kid, cert_pem in certs.items():
            if isinstance(cert_kid, str) and isinstance(cert_pem, str):
                try:
                    pubkeys[cert_kid] = _extract_pubkey_pem(cert_pem)
                except Exception:
                    continue

    with _certs_lock:
        _cached_certs = certs if isinstance(certs, dict) else {}
        _cached_pubkeys = pubkeys
        _certs_expires_at = time.time() + max(60, ttl - 30)
        return _cached_pubkeys.get(kid)


def verify_firebase_id_token(id_token: str, project_id: str) -> dict[str, Any]:
    parts = id_token.split(".")
    if len(parts) != 3:
        raise ValueError("Malformed Firebase ID token.")

    header_b64, payload_b64, sig_b64 = parts
    header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
    payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    signature = _b64url_decode(sig_b64)

    if not isinstance(header, dict) or not isinstance(payload, dict):
        raise ValueError("Invalid JWT structure.")
    if header.get("alg") != "RS256":
        raise ValueError("Unsupported token algorithm.")
    kid = header.get("kid")
    if not isinstance(kid, str) or not kid:
        raise ValueError("Missing key identifier.")

    now = int(time.time())
    expected_iss = f"https://securetoken.google.com/{project_id}"
    if payload.get("aud") != project_id:
        raise ValueError("Invalid token audience.")
    if payload.get("iss") != expected_iss:
        raise ValueError("Invalid token issuer.")
    sub = payload.get("sub")
    if not isinstance(sub, str) or not sub:
        raise ValueError("Missing token subject.")
    exp = payload.get("exp")
    if not isinstance(exp, (int, float)) or exp <= now:
        raise ValueError("Firebase ID token expired.")
    iat = payload.get("iat")
    if not isinstance(iat, (int, float)) or iat > now + 300:
        raise ValueError("Invalid token issued-at timestamp.")

    pubkey_pem = _get_public_key_for_kid(kid)
    if not pubkey_pem:
        raise ValueError("Unknown Firebase signing key.")

    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")

    with tempfile.TemporaryDirectory() as tmpdir:
        pub_path = os.path.join(tmpdir, "pub.pem")
        sig_path = os.path.join(tmpdir, "sig.bin")
        msg_path = os.path.join(tmpdir, "msg.txt")
        with open(pub_path, "wb") as f:
            f.write(pubkey_pem)
        with open(sig_path, "wb") as f:
            f.write(signature)
        with open(msg_path, "wb") as f:
            f.write(signing_input)

        res = subprocess.run(
            ["openssl", "dgst", "-sha256", "-verify", pub_path, "-signature", sig_path, msg_path],
            capture_output=True,
            timeout=5,
        )
        if res.returncode != 0:
            raise ValueError("Invalid Firebase ID token signature.")

    return {
        "uid": sub,
        "email": payload.get("email", ""),
        "email_verified": bool(payload.get("email_verified")),
        "name": payload.get("name", ""),
    }
