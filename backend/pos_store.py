from __future__ import annotations

import json
import os
import random
import secrets
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from backend.db import (
    get_connection,
    is_postgres_configured,
    load_full_state_from_pg,
    save_full_state_to_pg,
)

BACKEND_DIR = Path(__file__).resolve().parent
ROOT_DIR = BACKEND_DIR.parent
STORE_DIR = ROOT_DIR / ".data"
STORE_FILE = STORE_DIR / "pos-store.json"
_PG_LOCK_ID = 78420911

_store_lock = threading.RLock()

TECHNICIAN_REPAIR_FIELDS = {
    "status",
    "diagnosisNotes",
    "estimatedCost",
    "finalCost",
    "assignedTechnicianUid",
    "assignedTechnicianName",
}

ATTENDANT_REPAIR_FIELDS = {
    "paymentStatus",
    "paymentMethod",
    "mpesaRef",
    "amountReceived",
    "changeDue",
    "status",
    "finalCost",
}


def now_ts() -> dict[str, int]:
    ms = int(time.time() * 1000)
    return {
        "seconds": ms // 1000,
        "nanoseconds": (ms % 1000) * 1_000_000,
    }


def _to_base36(num: int) -> str:
    chars = "0123456789abcdefghijklmnopqrstuvwxyz"
    if num == 0:
        return "0"
    out: list[str] = []
    n = abs(num)
    while n > 0:
        n, rem = divmod(n, 36)
        out.append(chars[rem])
    return "".join(reversed(out))


def make_server_id(prefix: str) -> str:
    rand = secrets.token_hex(4)
    ts = _to_base36(int(time.time() * 1000))
    raw = f"{prefix}_{ts}_{rand}"
    return "".join(ch for ch in raw if ch.isalnum() or ch in ("_", "-"))


def _default_state() -> dict[str, Any]:
    return {
        "syncedAt": 0,
        "portalPinHash": None,
        "portalPinUpdatedAt": 0,
        "locations": [],
        "products": [],
        "inventory": [],
        "sales": [],
        "repairs": [],
        "movements": [],
        "staffRoster": [],
        "staffDirectory": [],
        "pendingSync": [],
        "mpesaTransactions": [],
    }


def _load_store_from_disk() -> dict[str, Any]:
    try:
        if not STORE_FILE.exists():
            return _default_state()
        parsed = json.loads(STORE_FILE.read_text(encoding="utf-8"))
        if not isinstance(parsed, dict):
            return _default_state()
        raw_pin_hash = parsed.get("portalPinHash")
        return {
            "syncedAt": parsed["syncedAt"] if isinstance(parsed.get("syncedAt"), (int, float)) else 0,
            "portalPinHash": raw_pin_hash if isinstance(raw_pin_hash, str) and raw_pin_hash else None,
            "portalPinUpdatedAt": (
                int(parsed["portalPinUpdatedAt"])
                if isinstance(parsed.get("portalPinUpdatedAt"), (int, float))
                else 0
            ),
            "locations": parsed["locations"] if isinstance(parsed.get("locations"), list) else [],
            "products": parsed["products"] if isinstance(parsed.get("products"), list) else [],
            "inventory": parsed["inventory"] if isinstance(parsed.get("inventory"), list) else [],
            "sales": parsed["sales"] if isinstance(parsed.get("sales"), list) else [],
            "repairs": parsed["repairs"] if isinstance(parsed.get("repairs"), list) else [],
            "movements": parsed["movements"] if isinstance(parsed.get("movements"), list) else [],
            "staffRoster": parsed["staffRoster"] if isinstance(parsed.get("staffRoster"), list) else [],
            "staffDirectory": parsed["staffDirectory"] if isinstance(parsed.get("staffDirectory"), list) else [],
            "pendingSync": parsed["pendingSync"] if isinstance(parsed.get("pendingSync"), list) else [],
            "mpesaTransactions": parsed["mpesaTransactions"] if isinstance(parsed.get("mpesaTransactions"), list) else [],
        }
    except Exception:
        return _default_state()


_last_loaded_mtime_ns: int = 0


def _current_store_mtime_ns() -> int:
    try:
        return STORE_FILE.stat().st_mtime_ns
    except FileNotFoundError:
        return 0


_store_state: dict[str, Any] = _load_store_from_disk()
_last_loaded_mtime_ns = _current_store_mtime_ns()


def _reload_if_disk_newer() -> None:
    global _store_state, _last_loaded_mtime_ns
    disk_mtime = _current_store_mtime_ns()
    if disk_mtime > _last_loaded_mtime_ns:
        _store_state = _load_store_from_disk()
        _last_loaded_mtime_ns = disk_mtime


def _save_store_to_disk() -> None:
    global _last_loaded_mtime_ns
    try:
        STORE_DIR.mkdir(parents=True, exist_ok=True)
        tmp_file = STORE_DIR / "pos-store.tmp.json"
        tmp_file.write_text(json.dumps(_store_state), encoding="utf-8")
        os.replace(tmp_file, STORE_FILE)
        _last_loaded_mtime_ns = _current_store_mtime_ns()
    except Exception as exc:
        print(f"Failed to persist POS store: {exc}")


@contextmanager
def _store_session(write: bool = False) -> Iterator[dict[str, Any]]:
    global _store_state
    with _store_lock:
        if is_postgres_configured():
            with get_connection() as conn:
                if write:
                    with conn.cursor() as cur:
                        cur.execute("SELECT pg_advisory_xact_lock(%s)", (_PG_LOCK_ID,))
                state = load_full_state_from_pg(conn, _default_state())
                yield state
                if write:
                    save_full_state_to_pg(conn, state)
                _store_state = state
        else:
            _reload_if_disk_newer()
            yield _store_state
            if write:
                _save_store_to_disk()


def replace_store_state(new_state: dict[str, Any]) -> dict[str, Any]:
    global _store_state
    with _store_lock:
        if is_postgres_configured():
            with get_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT pg_advisory_xact_lock(%s)", (_PG_LOCK_ID,))
                save_full_state_to_pg(conn, new_state)
                _store_state = new_state
        else:
            _store_state = new_state
            _save_store_to_disk()
        return _store_state


def get_store_state() -> dict[str, Any]:
    with _store_session(write=False) as state:
        return state


def get_portal_pin_config() -> dict[str, Any]:
    with _store_session(write=False) as state:
        pin_hash = state.get("portalPinHash")
        return {
            "enabled": isinstance(pin_hash, str) and len(pin_hash) > 0,
            "pinHash": pin_hash if isinstance(pin_hash, str) and pin_hash else None,
            "updatedAt": int(state.get("portalPinUpdatedAt") or 0),
        }


def set_portal_pin_config(pin_hash: str | None) -> dict[str, Any]:
    with _store_session(write=True) as state:
        now_ms = int(time.time() * 1000)
        state["portalPinHash"] = pin_hash if pin_hash else None
        state["portalPinUpdatedAt"] = now_ms if pin_hash else 0
        return {
            "enabled": bool(state["portalPinHash"]),
            "updatedAt": int(state["portalPinUpdatedAt"]),
        }


def find_staff_directory_member(login_identifier: str) -> dict[str, Any] | None:
    clean = login_identifier.strip().lower()
    if not clean:
        return None
    email_candidate = clean if "@" in clean else f"{clean}@staff.ndeimobile.local"
    with _store_session(write=False) as state:
        for member in state["staffDirectory"]:
            if not isinstance(member, dict):
                continue
            m_email = str(member.get("email") or "").strip().lower()
            m_user = str(member.get("username") or "").strip().lower()
            if m_email == email_candidate or (m_user and m_user == clean):
                return member
    return None


def apply_owner_snapshot(snapshot: dict[str, Any]) -> None:
    with _store_session(write=True) as state:
        if isinstance(snapshot.get("staffDirectory"), list):
            state["staffDirectory"] = snapshot["staffDirectory"]
        if isinstance(snapshot.get("staffRoster"), list):
            state["staffRoster"] = snapshot["staffRoster"]
        if isinstance(snapshot.get("locations"), list):
            state["locations"] = snapshot["locations"]
        if isinstance(snapshot.get("products"), list):
            state["products"] = snapshot["products"]
        # Only overwrite live operational tables when there are no un-reconciled staff mutations waiting
        if len(state["pendingSync"]) == 0:
            if isinstance(snapshot.get("inventory"), list):
                state["inventory"] = snapshot["inventory"]
            if isinstance(snapshot.get("sales"), list):
                state["sales"] = snapshot["sales"]
            if isinstance(snapshot.get("repairs"), list):
                state["repairs"] = snapshot["repairs"]
            if isinstance(snapshot.get("movements"), list):
                state["movements"] = snapshot["movements"]
        state["syncedAt"] = int(time.time() * 1000)


def upsert_staff_in_store(
    action: str,
    directory_entry: dict[str, Any] | None = None,
    roster_member: dict[str, Any] | None = None,
    email: str | None = None,
    active: bool | None = None,
    password_hash: str | None = None,
) -> None:
    with _store_session(write=True) as state:
        if action == "remove" and email:
            email_lower = email.strip().lower()
            existing = next(
                (m for m in state["staffDirectory"] if str(m.get("email", "")).lower() == email_lower),
                None,
            )
            state["staffDirectory"] = [
                m for m in state["staffDirectory"] if str(m.get("email", "")).lower() != email_lower
            ]
            if existing and existing.get("uid"):
                ex_uid = existing["uid"]
                state["staffRoster"] = [
                    r for r in state["staffRoster"] if r.get("uid") != ex_uid
                ]
            return

        if action == "toggle_active" and email and isinstance(active, bool):
            email_lower = email.strip().lower()
            ts = now_ts()
            updated_dir = []
            matched_uid = None
            for m in state["staffDirectory"]:
                if str(m.get("email", "")).lower() == email_lower:
                    copy_m = {**m, "active": active, "updatedAt": ts}
                    matched_uid = copy_m.get("uid")
                    updated_dir.append(copy_m)
                else:
                    updated_dir.append(m)
            state["staffDirectory"] = updated_dir
            if matched_uid:
                state["staffRoster"] = [
                    {**r, "active": active, "updatedAt": ts} if r.get("uid") == matched_uid else r
                    for r in state["staffRoster"]
                ]
            return

        if action == "update_password" and email and password_hash:
            email_lower = email.strip().lower()
            ts = now_ts()
            state["staffDirectory"] = [
                {
                    **m,
                    "authMethod": "terminal_password",
                    "passwordHash": password_hash,
                    "updatedAt": ts,
                }
                if str(m.get("email", "")).lower() == email_lower
                else m
                for m in state["staffDirectory"]
            ]
            return

        if isinstance(directory_entry, dict):
            email_lower = str(directory_entry.get("email", "")).strip().lower()
            idx = next(
                (
                    i
                    for i, m in enumerate(state["staffDirectory"])
                    if str(m.get("email", "")).lower() == email_lower
                ),
                -1,
            )
            if idx >= 0:
                state["staffDirectory"][idx] = {
                    **state["staffDirectory"][idx],
                    **directory_entry,
                }
            else:
                state["staffDirectory"].append(directory_entry)

        if isinstance(roster_member, dict):
            r_uid = roster_member.get("uid")
            r_idx = next(
                (i for i, r in enumerate(state["staffRoster"]) if r.get("uid") == r_uid),
                -1,
            )
            if r_idx >= 0:
                state["staffRoster"][r_idx] = {
                    **state["staffRoster"][r_idx],
                    **roster_member,
                }
            else:
                state["staffRoster"].append(roster_member)

        state["syncedAt"] = max(int(state["syncedAt"]), int(time.time() * 1000))


def acknowledge_pending_sync(sync_ids: list[str]) -> None:
    id_set = set(sync_ids)
    with _store_session(write=True) as state:
        state["pendingSync"] = [
            op for op in state["pendingSync"] if op.get("syncId") not in id_set
        ]


def create_sale_in_store(
    location_id: str,
    attendant_uid: str,
    attendant_name: str,
    customer_name: str,
    customer_phone: str,
    items: list[dict[str, Any]],
    discount: float,
    payment_method: str,
    mpesa_ref: str = "",
    amount_received: float | None = None,
    change_due: float | None = None,
    payment_status: str = "paid",
) -> dict[str, Any]:
    with _store_session(write=True) as state:
        loc_exists = any(l.get("id") == location_id for l in state["locations"])
        if not loc_exists:
            raise ValueError("Selected branch location not found.")
        if not isinstance(items, list) or len(items) == 0 or len(items) > 50:
            raise ValueError("Order must contain between 1 and 50 items.")

        inv_by_id = {i.get("id"): i for i in state["inventory"]}
        aggregated_req: dict[str, dict[str, Any]] = {}

        for line in items:
            qty = line.get("quantity")
            if isinstance(qty, bool) or not isinstance(qty, int) or qty <= 0:
                raise ValueError(f"Invalid quantity for {line.get('productName', 'item')}.")
            inv_id = str(line.get("inventoryId", ""))
            prev = aggregated_req.get(inv_id)
            aggregated_req[inv_id] = {
                "qty": (prev["qty"] if prev else 0) + qty,
                "productName": str(line.get("productName", "item")),
            }

        for inv_id, req in aggregated_req.items():
            inv = inv_by_id.get(inv_id)
            if not inv:
                raise ValueError(f"Inventory item missing for {req['productName']}.")
            avail = int(inv.get("quantity", 0))
            if avail < req["qty"]:
                raise ValueError(
                    f"Insufficient stock for {req['productName']}. Available: {avail}, Requested: {req['qty']}."
                )

        ts = now_ts()
        sale_id = make_server_id("sale")
        year = time.gmtime().tm_year
        receipt_num = f"NMA-{year}-{random.randint(1000, 9999)}"
        subtotal = sum(float(i.get("lineTotal", 0) or 0) for i in items)
        clean_discount = max(0.0, min(subtotal, float(discount or 0)))
        total_amount = max(0.0, subtotal - clean_discount)

        inventory_updates: list[dict[str, Any]] = []
        new_movements: list[dict[str, Any]] = []

        for line in items:
            inv_id = str(line.get("inventoryId", ""))
            inv = inv_by_id[inv_id]
            prev_qty = int(inv.get("quantity", 0))
            qty = int(line["quantity"])
            new_qty = prev_qty - qty
            inv["quantity"] = new_qty
            inv["updatedByUid"] = attendant_uid
            inv["updatedAt"] = ts

            inventory_updates.append(
                {
                    "inventoryId": inv_id,
                    "quantity": new_qty,
                    "updatedByUid": attendant_uid,
                    "locationId": location_id,
                    "productId": line.get("productId", ""),
                }
            )

            mov = {
                "id": make_server_id("mov"),
                "locationId": location_id,
                "productId": line.get("productId", ""),
                "productName": line.get("productName", ""),
                "type": "sale_deduction",
                "quantityDelta": -qty,
                "previousQty": prev_qty,
                "newQty": new_qty,
                "referenceId": receipt_num,
                "note": (
                    f"Credit sale to {customer_name}"
                    if payment_status == "unpaid"
                    else f"POS sale ({payment_method.upper()})"
                ),
                "performedByUid": attendant_uid,
                "performedByName": attendant_name,
                "createdAt": ts,
            }
            new_movements.append(mov)

        clean_customer_name = (customer_name.strip() or "Walk-in Customer")[:100]
        sale: dict[str, Any] = {
            "id": sale_id,
            "receiptNumber": receipt_num,
            "locationId": location_id,
            "attendantUid": attendant_uid,
            "attendantName": attendant_name,
            "customerName": clean_customer_name,
            "customerPhone": customer_phone.strip()[:30],
            "items": items,
            "subtotal": subtotal,
            "discount": clean_discount,
            "totalAmount": total_amount,
            "paymentMethod": payment_method,
            "mpesaRef": (mpesa_ref or "").strip()[:40],
            "amountReceived": (
                max(0.0, float(amount_received if amount_received is not None else total_amount))
                if payment_method == "cash"
                else 0
            ),
            "changeDue": (
                max(0.0, float(change_due if change_due is not None else 0))
                if payment_method == "cash"
                else 0
            ),
            "paymentStatus": payment_status,
            "orderStatus": "completed",
            "createdAt": ts,
            "updatedAt": ts,
        }
        if payment_status == "paid":
            sale["settledByUid"] = attendant_uid
            sale["settledByName"] = attendant_name
            sale["paidAt"] = ts
        else:
            sale["paidAt"] = None

        state["sales"] = [sale, *state["sales"]]
        state["movements"] = [*new_movements, *state["movements"]]
        state["pendingSync"].append(
            {
                "syncId": make_server_id("sync"),
                "kind": "dispense_sale",
                "sale": sale,
                "inventoryUpdates": inventory_updates,
                "movements": new_movements,
            }
        )
        return sale


def settle_sale_in_store(
    sale_id: str,
    payment_method: str,
    mpesa_ref: str = "",
    amount_received: float | None = None,
    change_due: float | None = None,
    settled_by_uid: str = "",
    settled_by_name: str = "",
) -> None:
    with _store_session(write=True) as state:
        sale = next((s for s in state["sales"] if s.get("id") == sale_id), None)
        if not sale:
            raise ValueError("Sale order not found.")
        if sale.get("orderStatus") == "cancelled":
            raise ValueError("Cannot settle a cancelled order.")
        if sale.get("paymentStatus") == "paid":
            raise ValueError("Order is already paid.")

        ts = now_ts()
        sale["paymentStatus"] = "paid"
        sale["paymentMethod"] = payment_method
        sale["mpesaRef"] = (mpesa_ref or "").strip()[:40]
        sale["amountReceived"] = (
            max(0.0, float(amount_received if amount_received is not None else 0))
            if payment_method == "cash"
            else 0
        )
        sale["changeDue"] = (
            max(0.0, float(change_due if change_due is not None else 0))
            if payment_method == "cash"
            else 0
        )
        sale["settledByUid"] = settled_by_uid
        sale["settledByName"] = settled_by_name
        sale["paidAt"] = ts
        sale["updatedAt"] = ts

        state["pendingSync"].append(
            {
                "syncId": make_server_id("sync"),
                "kind": "settle_sale",
                "saleId": sale["id"],
                "paymentMethod": sale["paymentMethod"],
                "mpesaRef": sale["mpesaRef"],
                "amountReceived": sale["amountReceived"],
                "changeDue": sale["changeDue"],
                "settledByUid": settled_by_uid,
                "settledByName": settled_by_name,
            }
        )


def cancel_sale_in_store(
    sale_id: str,
    cancel_reason: str,
    cancelled_by_uid: str,
    cancelled_by_name: str,
) -> None:
    reason = cancel_reason.strip()
    if len(reason) < 3:
        raise ValueError("Please provide a clear cancellation reason (at least 3 characters).")

    with _store_session(write=True) as state:
        sale = next((s for s in state["sales"] if s.get("id") == sale_id), None)
        if not sale:
            raise ValueError("Sale order does not exist.")
        if sale.get("orderStatus") == "cancelled":
            raise ValueError("This order has already been cancelled.")

        ts = now_ts()
        inv_by_id = {i.get("id"): i for i in state["inventory"]}
        inventory_updates: list[dict[str, Any]] = []
        new_movements: list[dict[str, Any]] = []

        for line in sale.get("items", []):
            inv_id = line.get("inventoryId")
            inv = inv_by_id.get(inv_id)
            if not inv:
                continue
            prev_qty = int(inv.get("quantity", 0))
            qty = int(line.get("quantity", 0))
            restored_qty = prev_qty + qty
            inv["quantity"] = restored_qty
            inv["updatedByUid"] = cancelled_by_uid
            inv["updatedAt"] = ts

            inventory_updates.append(
                {
                    "inventoryId": inv_id,
                    "quantity": restored_qty,
                    "updatedByUid": cancelled_by_uid,
                    "locationId": sale.get("locationId", ""),
                    "productId": line.get("productId", ""),
                }
            )
            new_movements.append(
                {
                    "id": make_server_id("mov"),
                    "locationId": sale.get("locationId", ""),
                    "productId": line.get("productId", ""),
                    "productName": line.get("productName", ""),
                    "type": "sale_cancellation_restock",
                    "quantityDelta": qty,
                    "previousQty": prev_qty,
                    "newQty": restored_qty,
                    "referenceId": sale.get("receiptNumber", ""),
                    "note": f"Cancelled sale restock: {reason[:160]}",
                    "performedByUid": cancelled_by_uid,
                    "performedByName": cancelled_by_name,
                    "createdAt": ts,
                }
            )

        sale["orderStatus"] = "cancelled"
        sale["cancelledByUid"] = cancelled_by_uid
        sale["cancelledByName"] = cancelled_by_name
        sale["cancelReason"] = reason[:240]
        sale["cancelledAt"] = ts
        sale["updatedAt"] = ts

        state["movements"] = [*new_movements, *state["movements"]]
        state["pendingSync"].append(
            {
                "syncId": make_server_id("sync"),
                "kind": "cancel_sale",
                "saleId": sale["id"],
                "cancelReason": sale["cancelReason"],
                "cancelledByUid": cancelled_by_uid,
                "cancelledByName": cancelled_by_name,
                "inventoryUpdates": inventory_updates,
                "movements": new_movements,
            }
        )


def create_repair_in_store(
    location_id: str,
    customer_name: str,
    customer_phone: str,
    device_brand: str,
    device_model: str,
    imei_or_serial: str,
    issue_description: str,
    estimated_cost: float,
    assigned_technician_uid: str,
    assigned_technician_name: str,
    created_by_uid: str,
) -> dict[str, Any]:
    with _store_session(write=True) as state:
        loc_id = location_id.strip()
        if not loc_id or len(loc_id) > 128 or not all(
            ch.isalnum() or ch in ("_", "-") for ch in loc_id
        ):
            raise ValueError("Invalid branch location ID.")
        loc_exists = any(l.get("id") == loc_id for l in state["locations"])
        if not loc_exists:
            raise ValueError("Selected branch location not found.")

        clean_customer_name = customer_name.strip()[:100]
        clean_customer_phone = customer_phone.strip()
        clean_brand = device_brand.strip()[:60]
        clean_model = device_model.strip()[:80]
        clean_imei = imei_or_serial.strip()[:64]
        clean_issue = issue_description.strip()
        clean_creator_uid = created_by_uid.strip()

        if len(clean_customer_name) < 1:
            raise ValueError("Customer name is required.")
        if len(clean_customer_phone) < 5 or len(clean_customer_phone) > 30:
            raise ValueError("Customer phone number must be between 5 and 30 characters.")
        if len(clean_brand) < 1:
            raise ValueError("Device brand is required.")
        if len(clean_model) < 1:
            raise ValueError("Device model is required.")
        if len(clean_issue) < 3 or len(clean_issue) > 400:
            raise ValueError("Issue description must be between 3 and 400 characters.")
        if not clean_creator_uid or len(clean_creator_uid) > 128 or not all(
            ch.isalnum() or ch in ("_", "-") for ch in clean_creator_uid
        ):
            raise ValueError("Invalid staff account identifier.")

        ts = now_ts()
        year = time.gmtime().tm_year
        est = max(0.0, float(estimated_cost or 0))
        repair: dict[str, Any] = {
            "id": make_server_id("rep"),
            "ticketNumber": f"REP-{year}-{random.randint(1000, 9999)}",
            "locationId": loc_id,
            "customerName": clean_customer_name,
            "customerPhone": clean_customer_phone,
            "deviceBrand": clean_brand,
            "deviceModel": clean_model,
            "imeiOrSerial": clean_imei,
            "issueDescription": clean_issue,
            "status": "received",
            "assignedTechnicianUid": assigned_technician_uid.strip()[:128],
            "assignedTechnicianName": (assigned_technician_name or "Unassigned").strip()[:100] or "Unassigned",
            "createdByUid": clean_creator_uid,
            "diagnosisNotes": "",
            "partsUsed": [],
            "estimatedCost": est,
            "finalCost": est,
            "paymentStatus": "unpaid",
            "paymentMethod": "credit",
            "mpesaRef": "",
            "createdAt": ts,
            "updatedAt": ts,
        }

        state["repairs"] = [repair, *state["repairs"]]
        state["pendingSync"].append(
            {
                "syncId": make_server_id("sync"),
                "kind": "create_repair",
                "repair": repair,
            }
        )
        return repair


def update_repair_in_store(
    repair_id: str,
    actor_uid: str,
    actor_role: str,
    updates: dict[str, Any],
) -> None:
    with _store_session(write=True) as state:
        repair = next((r for r in state["repairs"] if r.get("id") == repair_id), None)
        if not repair:
            raise ValueError("Repair ticket not found.")
        if actor_role != "owner" and repair.get("status") == "cancelled":
            raise ValueError("Cancelled repair tickets cannot be edited.")

        allowed_set = (
            None
            if actor_role == "owner"
            else TECHNICIAN_REPAIR_FIELDS
            if actor_role == "technician"
            else ATTENDANT_REPAIR_FIELDS
        )

        if actor_role == "technician":
            assigned = repair.get("assignedTechnicianUid", "")
            if assigned != "" and assigned != actor_uid:
                raise ValueError(
                    "You can only update repair tickets assigned to you or unassigned tickets."
                )

        clean_updates: dict[str, Any] = {}
        for key, value in updates.items():
            if allowed_set is not None and key not in allowed_set:
                raise ValueError(f'Role "{actor_role}" cannot update field "{key}".')
            clean_updates[key] = value

        if actor_role == "technician" and not clean_updates.get("assignedTechnicianUid"):
            clean_updates["assignedTechnicianUid"] = actor_uid

        repair.update(clean_updates)
        repair["updatedAt"] = now_ts()

        state["pendingSync"].append(
            {
                "syncId": make_server_id("sync"),
                "kind": "update_repair",
                "repairId": repair["id"],
                "updates": clean_updates,
            }
        )


def consume_repair_part_in_store(
    repair_id: str,
    inventory_id: str,
    quantity: float,
    staff_uid: str,
    staff_name: str,
    staff_role: str,
) -> None:
    qty = int(quantity)
    if qty <= 0:
        raise ValueError("Quantity must be greater than zero.")

    with _store_session(write=True) as state:
        repair = next((r for r in state["repairs"] if r.get("id") == repair_id), None)
        inv = next((i for i in state["inventory"] if i.get("id") == inventory_id), None)
        if not repair or not inv:
            raise ValueError("Repair ticket or inventory item not found.")

        if staff_role == "technician":
            assigned = repair.get("assignedTechnicianUid", "")
            if assigned != "" and assigned != staff_uid:
                raise ValueError("This repair ticket is assigned to another technician.")

        avail = int(inv.get("quantity", 0))
        if avail < qty:
            raise ValueError(f"Insufficient spare part stock ({avail} available).")

        ts = now_ts()
        prev_qty = avail
        new_qty = prev_qty - qty
        inv["quantity"] = new_qty
        inv["updatedByUid"] = staff_uid
        inv["updatedAt"] = ts

        unit_cost = float(inv.get("sellingPrice", 0) or 0)
        new_part = {
            "productId": inv.get("productId", ""),
            "inventoryId": inv["id"],
            "productName": inv.get("productName", ""),
            "quantity": qty,
            "unitCost": unit_cost,
        }
        parts_used = list(repair.get("partsUsed") or [])
        parts_used.append(new_part)
        repair["partsUsed"] = parts_used[:20]
        repair["finalCost"] = float(repair.get("finalCost", 0) or 0) + unit_cost * qty
        if not repair.get("assignedTechnicianUid"):
            repair["assignedTechnicianUid"] = staff_uid
            repair["assignedTechnicianName"] = staff_name
        repair["updatedAt"] = ts

        movement = {
            "id": make_server_id("mov"),
            "locationId": inv.get("locationId", ""),
            "productId": inv.get("productId", ""),
            "productName": inv.get("productName", ""),
            "type": "repair_part_usage",
            "quantityDelta": -qty,
            "previousQty": prev_qty,
            "newQty": new_qty,
            "referenceId": repair.get("ticketNumber", ""),
            "note": f"Used on {repair.get('deviceBrand', '')} {repair.get('deviceModel', '')}",
            "performedByUid": staff_uid,
            "performedByName": staff_name,
            "createdAt": ts,
        }
        state["movements"] = [movement, *state["movements"]]
        state["pendingSync"].append(
            {
                "syncId": make_server_id("sync"),
                "kind": "consume_repair_part",
                "repairId": repair["id"],
                "partsUsed": repair["partsUsed"],
                "finalCost": repair["finalCost"],
                "inventoryId": inv["id"],
                "quantity": new_qty,
                "updatedByUid": staff_uid,
                "movement": movement,
            }
        )


def create_mpesa_transaction_in_store(tx: dict[str, Any]) -> None:
    with _store_session(write=True) as state:
        state["mpesaTransactions"] = [tx, *state["mpesaTransactions"]][:200]


def find_mpesa_transaction_by_checkout_id(checkout_request_id: str) -> dict[str, Any] | None:
    with _store_session(write=False) as state:
        return next(
            (
                t
                for t in state["mpesaTransactions"]
                if t.get("checkoutRequestId") == checkout_request_id
            ),
            None,
        )


def update_mpesa_transaction_in_store(
    checkout_request_id: str,
    updates: dict[str, Any],
) -> dict[str, Any] | None:
    with _store_session(write=True) as state:
        tx = next(
            (
                t
                for t in state["mpesaTransactions"]
                if t.get("checkoutRequestId") == checkout_request_id
            ),
            None,
        )
        if not tx:
            return None
        for key, value in updates.items():
            if key in ("id", "checkoutRequestId", "callbackToken"):
                continue
            tx[key] = value
        tx["updatedAt"] = int(time.time() * 1000)
        return tx


def list_recent_mpesa_transactions(limit: int = 30) -> list[dict[str, Any]]:
    with _store_session(write=False) as state:
        return list(state["mpesaTransactions"][:limit])
