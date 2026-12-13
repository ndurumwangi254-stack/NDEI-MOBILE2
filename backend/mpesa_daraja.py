from __future__ import annotations

import base64
import datetime
import hmac
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

PLACEHOLDER_VALUES = {
    "",
    "MY_MPESA_CONSUMER_KEY",
    "MY_MPESA_CONSUMER_SECRET",
    "MY_MPESA_SHORTCODE",
    "MY_MPESA_PASSKEY",
    "MY_MPESA_TILL_OR_STORE_NUMBER",
}

_token_lock = threading.Lock()
_cached_oauth_token: dict[str, Any] | None = None


def _read_env_clean(key: str) -> str:
    val = (os.environ.get(key) or "").strip()
    return "" if val in PLACEHOLDER_VALUES else val


def get_mpesa_config() -> dict[str, Any]:
    raw_env = (os.environ.get("MPESA_ENV") or "sandbox").strip().lower()
    env = "production" if raw_env == "production" else "sandbox"
    base_url = (
        "https://api.safaricom.co.ke"
        if env == "production"
        else "https://sandbox.safaricom.co.ke"
    )

    consumer_key = _read_env_clean("MPESA_CONSUMER_KEY")
    consumer_secret = _read_env_clean("MPESA_CONSUMER_SECRET")
    shortcode = _read_env_clean("MPESA_SHORTCODE")
    passkey = _read_env_clean("MPESA_PASSKEY")
    till_number = _read_env_clean("MPESA_TILL_NUMBER")

    raw_type = (os.environ.get("MPESA_TRANSACTION_TYPE") or "").strip()
    transaction_type = (
        "CustomerBuyGoodsOnline"
        if raw_type == "CustomerBuyGoodsOnline"
        else "CustomerPayBillOnline"
    )

    missing_fields: list[str] = []
    if not consumer_key:
        missing_fields.append("MPESA_CONSUMER_KEY")
    if not consumer_secret:
        missing_fields.append("MPESA_CONSUMER_SECRET")
    if not shortcode:
        missing_fields.append("MPESA_SHORTCODE")
    if not passkey:
        missing_fields.append("MPESA_PASSKEY")

    display_code = till_number or shortcode
    if len(display_code) >= 4:
        shortcode_masked = f"{display_code[:2]}•••{display_code[-2:]}"
    elif display_code:
        shortcode_masked = "••••"
    else:
        shortcode_masked = ""

    party_b = (
        till_number
        if transaction_type == "CustomerBuyGoodsOnline" and till_number
        else shortcode
    )

    return {
        "configured": len(missing_fields) == 0,
        "env": env,
        "baseUrl": base_url,
        "consumerKey": consumer_key,
        "consumerSecret": consumer_secret,
        "shortcode": shortcode,
        "partyB": party_b,
        "passkey": passkey,
        "transactionType": transaction_type,
        "missingFields": missing_fields,
        "shortcodeMasked": shortcode_masked,
    }


def normalize_kenyan_mpesa_phone(raw_phone: str) -> str:
    digits = re.sub(r"[\s\-()+]", "", raw_phone)
    if re.fullmatch(r"254(7|1)\d{8}", digits):
        return digits
    if re.fullmatch(r"0(7|1)\d{8}", digits):
        return f"254{digits[1:]}"
    if re.fullmatch(r"(7|1)\d{8}", digits):
        return f"254{digits}"
    raise ValueError(
        "Enter a valid Kenyan M-Pesa phone number (e.g. 0712345678, 0112345678, or 254712345678)."
    )


def get_nairobi_timestamp() -> str:
    nairobi_tz = datetime.timezone(datetime.timedelta(hours=3))
    now_nairobi = datetime.datetime.now(nairobi_tz)
    return now_nairobi.strftime("%Y%m%d%H%M%S")


def build_daraja_password(shortcode: str, passkey: str, timestamp: str) -> str:
    raw = f"{shortcode}{passkey}{timestamp}".encode("utf-8")
    return base64.b64encode(raw).decode("ascii")


def build_callback_url(callback_token: str, request_origin_host: str = "") -> str:
    env_app_url = (os.environ.get("APP_URL") or "").strip().rstrip("/")
    if (
        env_app_url
        and env_app_url != "MY_APP_URL"
        and re.fullmatch(r"https://[a-zA-Z0-9.-]+(:\d+)?", env_app_url)
    ):
        base = env_app_url
    elif (
        request_origin_host
        and not re.match(r"^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$", request_origin_host, re.I)
        and re.fullmatch(r"[a-zA-Z0-9.-]+(:\d+)?", request_origin_host)
    ):
        base = f"https://{request_origin_host}"
    else:
        base = "https://ndeimobile-pos.example.com"
    return f"{base}/api/mpesa/callback?token={urllib.parse.quote(callback_token, safe='')}"


def _http_json(
    url: str,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    body_obj: dict[str, Any] | None = None,
    timeout: float = 15.0,
) -> tuple[int, dict[str, Any]]:
    data = json.dumps(body_obj).encode("utf-8") if body_obj is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            try:
                parsed = json.loads(raw) if raw else {}
            except Exception:
                parsed = {}
            return resp.status, parsed if isinstance(parsed, dict) else {}
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw) if raw else {}
        except Exception:
            parsed = {}
        return err.code, parsed if isinstance(parsed, dict) else {}


def get_daraja_access_token(config: dict[str, Any]) -> str:
    global _cached_oauth_token
    now_ms = int(time.time() * 1000)
    with _token_lock:
        if (
            _cached_oauth_token
            and _cached_oauth_token.get("env") == config["env"]
            and now_ms < _cached_oauth_token.get("expiresAt", 0)
        ):
            return str(_cached_oauth_token["token"])

    credentials = base64.b64encode(
        f"{config['consumerKey']}:{config['consumerSecret']}".encode("utf-8")
    ).decode("ascii")

    status, payload = _http_json(
        f"{config['baseUrl']}/oauth/v1/generate?grant_type=client_credentials",
        method="GET",
        headers={"Authorization": f"Basic {credentials}"},
        timeout=15.0,
    )

    access_token = payload.get("access_token")
    if status < 200 or status >= 300 or not access_token:
        raise RuntimeError(
            payload.get("errorMessage")
            or "Failed to authenticate with Safaricom M-Pesa Daraja API."
        )

    try:
        expires_in = int(payload.get("expires_in") or 3599)
    except (TypeError, ValueError):
        expires_in = 3599
    ttl_seconds = max(60, expires_in - 60)

    with _token_lock:
        _cached_oauth_token = {
            "token": str(access_token),
            "expiresAt": int(time.time() * 1000) + ttl_seconds * 1000,
            "env": config["env"],
        }
    return str(access_token)


def initiate_daraja_stk_push(
    config: dict[str, Any],
    phone: str,
    amount: float,
    account_reference: str,
    transaction_desc: str,
    callback_url: str,
) -> dict[str, str]:
    token = get_daraja_access_token(config)
    timestamp = get_nairobi_timestamp()
    password = build_daraja_password(config["shortcode"], config["passkey"], timestamp)

    clean_ref = re.sub(r"[^a-zA-Z0-9\-]", "", account_reference)[:12] or "NdeiMobile"
    clean_desc = re.sub(r"[^a-zA-Z0-9 \-]", "", transaction_desc)[:13] or "Ndei POS Pay"

    body = {
        "BusinessShortCode": config["shortcode"],
        "Password": password,
        "Timestamp": timestamp,
        "TransactionType": config["transactionType"],
        "Amount": max(1, round(amount)),
        "PartyA": phone,
        "PartyB": config["partyB"],
        "PhoneNumber": phone,
        "CallBackURL": callback_url,
        "AccountReference": clean_ref,
        "TransactionDesc": clean_desc,
    }

    status, data = _http_json(
        f"{config['baseUrl']}/mpesa/stkpush/v1/processrequest",
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        body_obj=body,
        timeout=20.0,
    )

    if (
        status < 200
        or status >= 300
        or str(data.get("ResponseCode", "")) != "0"
        or not data.get("CheckoutRequestID")
    ):
        raise RuntimeError(
            data.get("errorMessage")
            or data.get("ResponseDescription")
            or "Safaricom declined the M-Pesa STK Push request. Check shortcode & phone."
        )

    return {
        "merchantRequestId": str(data.get("MerchantRequestID") or ""),
        "checkoutRequestId": str(data["CheckoutRequestID"]),
        "responseCode": str(data["ResponseCode"]),
        "responseDescription": str(data.get("ResponseDescription") or "Success"),
        "customerMessage": str(
            data.get("CustomerMessage") or "M-Pesa payment prompt sent to customer phone."
        ),
    }


def query_daraja_stk_status(
    config: dict[str, Any],
    checkout_request_id: str,
) -> dict[str, Any]:
    token = get_daraja_access_token(config)
    timestamp = get_nairobi_timestamp()
    password = build_daraja_password(config["shortcode"], config["passkey"], timestamp)

    _status, data = _http_json(
        f"{config['baseUrl']}/mpesa/stkpushquery/v1/query",
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        body_obj={
            "BusinessShortCode": config["shortcode"],
            "Password": password,
            "Timestamp": timestamp,
            "CheckoutRequestID": checkout_request_id,
        },
        timeout=15.0,
    )

    if data.get("errorCode") == "500.001.1001" or data.get("ResultCode") is None:
        return {
            "status": "pending",
            "resultDesc": data.get("errorMessage") or "Waiting for customer to enter M-Pesa PIN...",
        }

    try:
        code = int(data.get("ResultCode"))
    except (TypeError, ValueError):
        code = None

    if code == 0:
        return {
            "status": "paid",
            "resultCode": 0,
            "resultDesc": data.get("ResultDesc") or "The service request is processed successfully.",
        }
    if code == 1032:
        return {
            "status": "cancelled",
            "resultCode": code,
            "resultDesc": "Customer cancelled the M-Pesa PIN prompt on their phone.",
        }
    if code == 1037:
        return {
            "status": "failed",
            "resultCode": code,
            "resultDesc": "M-Pesa prompt timed out. Ask customer to unlock phone and retry.",
        }
    if code == 1:
        return {
            "status": "failed",
            "resultCode": code,
            "resultDesc": "Insufficient M-Pesa balance on customer phone.",
        }
    if code == 2001:
        return {
            "status": "failed",
            "resultCode": code,
            "resultDesc": "Customer entered an incorrect M-Pesa PIN.",
        }

    return {
        "status": "failed",
        "resultCode": code,
        "resultDesc": data.get("ResultDesc") or "M-Pesa payment was not completed.",
    }


def verify_callback_token_equal(expected: str, provided: str) -> bool:
    a = expected.encode("utf-8")
    b = provided.encode("utf-8")
    return len(a) > 0 and len(a) == len(b) and hmac.compare_digest(a, b)
