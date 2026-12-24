#!/usr/bin/env python3
"""
Localhost test data seeder for Ndei Mobile Accessories POS & Repair.

Populates .data/pos-store.json with branches, SKUs, multi-branch stock levels,
direct-login staff accounts (attendants & repair technicians), sample sales,
repair tickets, stock movements, and sample M-Pesa STK transactions so you can
test every workflow on http://localhost:3000 without needing to sync from Google first.

Usage:
  python3 seed/seed.py               # Seed if empty, or merge missing test items
  python3 seed/seed.py --reset       # Wipe .data/pos-store.json and seed fresh
  python3 seed/seed.py --summary     # Show current counts and test accounts
  python3 seed/seed.py --password MyPass123   # Custom password for seeded staff
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import secrets
import sys
import time
from pathlib import Path
from typing import Any

SEED_DIR = Path(__file__).resolve().parent
ROOT_DIR = SEED_DIR.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from backend.db import is_postgres_configured  # noqa: E402
from backend.pos_store import (  # noqa: E402
    STORE_FILE,
    get_store_state,
    now_ts,
    replace_store_state,
)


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


INITIAL_PRODUCTS: list[dict[str, Any]] = [
    {
        "id": "prod_gan65",
        "sku": "NMA-CHG-001",
        "barcode": "6941234500011",
        "name": "Anker 65W GaN Dual USB-C Fast Charger + Cable",
        "category": "Chargers & Cables",
        "brand": "Anker",
        "costPrice": 2400,
        "sellingPrice": 3800,
        "reorderLevel": 5,
        "unit": "pcs",
        "imageKey": "charger",
        "karatinaQty": 18,
        "nyeriQty": 8,
    },
    {
        "id": "prod_pb20k",
        "sku": "NMA-PWB-002",
        "barcode": "6941234500028",
        "name": "Oraimo 20,000mAh MagSafe & PD Power Bank",
        "category": "Power Banks",
        "brand": "Oraimo",
        "costPrice": 2800,
        "sellingPrice": 4500,
        "reorderLevel": 4,
        "unit": "pcs",
        "imageKey": "powerbank",
        "karatinaQty": 14,
        "nyeriQty": 6,
    },
    {
        "id": "prod_anc_buds",
        "sku": "NMA-AUD-003",
        "barcode": "6941234500035",
        "name": "JBL Tune 230NC Wireless Earbuds",
        "category": "Audio & Earbuds",
        "brand": "JBL",
        "costPrice": 4200,
        "sellingPrice": 6500,
        "reorderLevel": 3,
        "unit": "pcs",
        "imageKey": "earbuds",
        "karatinaQty": 11,
        "nyeriQty": 5,
    },
    {
        "id": "prod_aramid_kit",
        "sku": "NMA-PRT-004",
        "barcode": "6941234500042",
        "name": "Aramid Fiber Case & Sapphire 9H Glass Kit",
        "category": "Cases & Protection",
        "brand": "Spigen",
        "costPrice": 900,
        "sellingPrice": 1850,
        "reorderLevel": 10,
        "unit": "kit",
        "imageKey": "protection",
        "karatinaQty": 28,
        "nyeriQty": 15,
    },
    {
        "id": "prod_sam45w",
        "sku": "NMA-CHG-005",
        "barcode": "6941234500059",
        "name": "Samsung Super Fast 45W Type-C Adapter",
        "category": "Chargers & Cables",
        "brand": "Samsung",
        "costPrice": 1450,
        "sellingPrice": 2500,
        "reorderLevel": 6,
        "unit": "pcs",
        "imageKey": "charger",
        "karatinaQty": 16,
        "nyeriQty": 9,
    },
    {
        "id": "prod_oled_ip13",
        "sku": "NMA-PRT-101",
        "barcode": "6941234500066",
        "name": "iPhone 13 / 14 OLED Display Assembly (OEM)",
        "category": "Spare Parts",
        "brand": "OEM Grade-A",
        "costPrice": 7500,
        "sellingPrice": 11500,
        "reorderLevel": 3,
        "unit": "unit",
        "imageKey": "repair",
        "karatinaQty": 5,
        "nyeriQty": 2,
    },
    {
        "id": "prod_usb_board",
        "sku": "NMA-PRT-102",
        "barcode": "6941234500073",
        "name": "Tecno Camon / Spark Type-C Charging Sub-Board",
        "category": "Spare Parts",
        "brand": "Tecno OEM",
        "costPrice": 650,
        "sellingPrice": 1400,
        "reorderLevel": 6,
        "unit": "unit",
        "imageKey": "repair",
        "karatinaQty": 12,
        "nyeriQty": 4,
    },
    {
        "id": "prod_sd128",
        "sku": "NMA-GAD-008",
        "barcode": "6941234500080",
        "name": "SanDisk Ultra 128GB High-Speed MicroSD",
        "category": "Smart Gadgets",
        "brand": "SanDisk",
        "costPrice": 1100,
        "sellingPrice": 1950,
        "reorderLevel": 8,
        "unit": "pcs",
        "imageKey": "default",
        "karatinaQty": 22,
        "nyeriQty": 10,
    },
]

TEST_STAFF_ACCOUNTS: list[dict[str, str]] = [
    {
        "uid": "staff_attendant1",
        "username": "attendant1",
        "email": "attendant1@staff.ndeimobile.local",
        "fullName": "Faith Muthoni",
        "role": "attendant",
        "locationId": "karatina-main",
        "specialty": "Counter Sales & M-Pesa Checkout",
    },
    {
        "uid": "staff_attendant2",
        "username": "attendant2",
        "email": "attendant2@staff.ndeimobile.local",
        "fullName": "Brian Kariuki",
        "role": "attendant",
        "locationId": "nyeri-branch",
        "specialty": "Express Kiosk Sales",
    },
    {
        "uid": "staff_tech1",
        "username": "tech1",
        "email": "tech1@staff.ndeimobile.local",
        "fullName": "Dennis Wachira",
        "role": "technician",
        "locationId": "karatina-main",
        "specialty": "Micro-soldering & Screen Replacement",
    },
    {
        "uid": "staff_tech2",
        "username": "tech2",
        "email": "tech2@staff.ndeimobile.local",
        "fullName": "Mercy Nyambura",
        "role": "technician",
        "locationId": "nyeri-branch",
        "specialty": "Charging Ports & Diagnostics",
    },
]


def build_seed_state(staff_password: str) -> dict[str, Any]:
    ts = now_ts()
    now_ms = int(time.time() * 1000)
    pw_hash = hash_password_scrypt(staff_password)

    locations = [
        {
            "id": "karatina-main",
            "name": "Karatina Town — Main Shop",
            "town": "Karatina Town, Nyeri",
            "address": "Commercial Street, Opposite Karatina Main Stage, Nyeri County",
            "phone": "+254 712 480 254",
            "hours": "Mon–Sat 8:00 AM – 7:30 PM",
            "isPrimary": True,
            "active": True,
            "createdAt": ts,
            "updatedAt": ts,
        },
        {
            "id": "nyeri-branch",
            "name": "Nyeri Town — Express Kiosk",
            "town": "Nyeri Town",
            "address": "Kimathi Way Arcade, Ground Floor, Nyeri",
            "phone": "+254 722 910 254",
            "hours": "Mon–Sat 8:30 AM – 7:00 PM",
            "isPrimary": False,
            "active": True,
            "createdAt": ts,
            "updatedAt": ts,
        },
    ]

    staff_directory: list[dict[str, Any]] = [
        {
            "email": "ndurumwangi254@gmail.com",
            "fullName": "Mr. Ndei",
            "role": "owner",
            "locationId": "karatina-main",
            "specialty": "Owner & Multi-Branch Oversight",
            "authMethod": "google",
            "active": True,
            "createdAt": ts,
            "updatedAt": ts,
        }
    ]
    staff_roster: list[dict[str, Any]] = []

    for acc in TEST_STAFF_ACCOUNTS:
        staff_directory.append(
            {
                "email": acc["email"],
                "username": acc["username"],
                "uid": acc["uid"],
                "authMethod": "terminal_password",
                "passwordHash": pw_hash,
                "fullName": acc["fullName"],
                "role": acc["role"],
                "locationId": acc["locationId"],
                "specialty": acc["specialty"],
                "active": True,
                "createdAt": ts,
                "updatedAt": ts,
            }
        )
        staff_roster.append(
            {
                "uid": acc["uid"],
                "displayName": acc["fullName"],
                "role": acc["role"],
                "locationId": acc["locationId"],
                "specialty": acc["specialty"],
                "active": True,
                "updatedAt": ts,
            }
        )

    products: list[dict[str, Any]] = []
    inventory: list[dict[str, Any]] = []
    for p in INITIAL_PRODUCTS:
        products.append(
            {
                "id": p["id"],
                "sku": p["sku"],
                "barcode": p["barcode"],
                "name": p["name"],
                "category": p["category"],
                "brand": p["brand"],
                "costPrice": p["costPrice"],
                "sellingPrice": p["sellingPrice"],
                "reorderLevel": p["reorderLevel"],
                "unit": p["unit"],
                "imageKey": p["imageKey"],
                "active": True,
                "createdAt": ts,
                "updatedAt": ts,
            }
        )
        inventory.append(
            {
                "id": f"karatina-main__{p['id']}",
                "locationId": "karatina-main",
                "productId": p["id"],
                "productName": p["name"],
                "sku": p["sku"],
                "barcode": p["barcode"],
                "category": p["category"],
                "sellingPrice": p["sellingPrice"],
                "quantity": p["karatinaQty"],
                "reorderLevel": p["reorderLevel"],
                "updatedByUid": "seed_script",
                "updatedAt": ts,
            }
        )
        inventory.append(
            {
                "id": f"nyeri-branch__{p['id']}",
                "locationId": "nyeri-branch",
                "productId": p["id"],
                "productName": p["name"],
                "sku": p["sku"],
                "barcode": p["barcode"],
                "category": p["category"],
                "sellingPrice": p["sellingPrice"],
                "quantity": p["nyeriQty"],
                "reorderLevel": p["reorderLevel"],
                "updatedByUid": "seed_script",
                "updatedAt": ts,
            }
        )

    sales = [
        {
            "id": "sale_seed_mpesa_1",
            "receiptNumber": "NMA-2026-4101",
            "locationId": "karatina-main",
            "attendantUid": "staff_attendant1",
            "attendantName": "Faith Muthoni",
            "customerName": "Peter Kamau",
            "customerPhone": "0714223344",
            "items": [
                {
                    "productId": "prod_gan65",
                    "inventoryId": "karatina-main__prod_gan65",
                    "sku": "NMA-CHG-001",
                    "barcode": "6941234500011",
                    "productName": "Anker 65W GaN Dual USB-C Fast Charger + Cable",
                    "quantity": 1,
                    "unitPrice": 3800,
                    "lineTotal": 3800,
                    "costPrice": 2400,
                }
            ],
            "subtotal": 3800,
            "discount": 0,
            "totalAmount": 3800,
            "paymentMethod": "mpesa",
            "mpesaRef": "UK84TEST01",
            "amountReceived": 0,
            "changeDue": 0,
            "paymentStatus": "paid",
            "orderStatus": "completed",
            "settledByUid": "staff_attendant1",
            "settledByName": "Faith Muthoni",
            "paidAt": ts,
            "createdAt": ts,
            "updatedAt": ts,
        },
        {
            "id": "sale_seed_cash_2",
            "receiptNumber": "NMA-2026-4102",
            "locationId": "karatina-main",
            "attendantUid": "staff_attendant1",
            "attendantName": "Faith Muthoni",
            "customerName": "Walk-in Customer",
            "customerPhone": "",
            "items": [
                {
                    "productId": "prod_aramid_kit",
                    "inventoryId": "karatina-main__prod_aramid_kit",
                    "sku": "NMA-PRT-004",
                    "barcode": "6941234500042",
                    "productName": "Aramid Fiber Case & Sapphire 9H Glass Kit",
                    "quantity": 1,
                    "unitPrice": 1850,
                    "lineTotal": 1850,
                    "costPrice": 900,
                }
            ],
            "subtotal": 1850,
            "discount": 0,
            "totalAmount": 1850,
            "paymentMethod": "cash",
            "mpesaRef": "",
            "amountReceived": 2000,
            "changeDue": 150,
            "paymentStatus": "paid",
            "orderStatus": "completed",
            "settledByUid": "staff_attendant1",
            "settledByName": "Faith Muthoni",
            "paidAt": ts,
            "createdAt": ts,
            "updatedAt": ts,
        },
        {
            "id": "sale_seed_credit_3",
            "receiptNumber": "NMA-2026-4103",
            "locationId": "karatina-main",
            "attendantUid": "staff_attendant1",
            "attendantName": "Faith Muthoni",
            "customerName": "Ann Wambui",
            "customerPhone": "0721556677",
            "items": [
                {
                    "productId": "prod_pb20k",
                    "inventoryId": "karatina-main__prod_pb20k",
                    "sku": "NMA-PWB-002",
                    "barcode": "6941234500028",
                    "productName": "Oraimo 20,000mAh MagSafe & PD Power Bank",
                    "quantity": 1,
                    "unitPrice": 4500,
                    "lineTotal": 4500,
                    "costPrice": 2800,
                }
            ],
            "subtotal": 4500,
            "discount": 0,
            "totalAmount": 4500,
            "paymentMethod": "credit",
            "mpesaRef": "",
            "amountReceived": 0,
            "changeDue": 0,
            "paymentStatus": "unpaid",
            "orderStatus": "completed",
            "paidAt": None,
            "createdAt": ts,
            "updatedAt": ts,
        },
    ]

    repairs = [
        {
            "id": "rep_seed_1",
            "ticketNumber": "REP-2026-1041",
            "locationId": "karatina-main",
            "customerName": "Grace Wanjiku",
            "customerPhone": "0712345678",
            "deviceBrand": "Apple",
            "deviceModel": "iPhone 13",
            "imeiOrSerial": "358492019482711",
            "issueDescription": "Cracked OLED display and weak battery health (71%)",
            "status": "in_repair",
            "assignedTechnicianUid": "staff_tech1",
            "assignedTechnicianName": "Dennis Wachira",
            "createdByUid": "staff_attendant1",
            "diagnosisNotes": "FaceID flex intact; ready for OEM OLED swap.",
            "partsUsed": [],
            "estimatedCost": 12500,
            "finalCost": 12500,
            "paymentStatus": "unpaid",
            "paymentMethod": "credit",
            "mpesaRef": "",
            "createdAt": ts,
            "updatedAt": ts,
        },
        {
            "id": "rep_seed_2",
            "ticketNumber": "REP-2026-1042",
            "locationId": "karatina-main",
            "customerName": "Samuel Mwangi",
            "customerPhone": "0723891402",
            "deviceBrand": "Samsung",
            "deviceModel": "Galaxy A54 5G",
            "imeiOrSerial": "352910482719304",
            "issueDescription": "Phone not fast-charging; loose USB-C port",
            "status": "received",
            "assignedTechnicianUid": "",
            "assignedTechnicianName": "Unassigned Queue",
            "createdByUid": "staff_attendant1",
            "diagnosisNotes": "",
            "partsUsed": [],
            "estimatedCost": 2200,
            "finalCost": 2200,
            "paymentStatus": "unpaid",
            "paymentMethod": "credit",
            "mpesaRef": "",
            "createdAt": ts,
            "updatedAt": ts,
        },
        {
            "id": "rep_seed_3",
            "ticketNumber": "REP-2026-1043",
            "locationId": "karatina-main",
            "customerName": "Joseph Njoroge",
            "customerPhone": "0798112233",
            "deviceBrand": "Tecno",
            "deviceModel": "Camon 20 Pro",
            "imeiOrSerial": "354019283746550",
            "issueDescription": "Replaced damaged Type-C charging sub-board",
            "status": "ready_for_pickup",
            "assignedTechnicianUid": "staff_tech1",
            "assignedTechnicianName": "Dennis Wachira",
            "createdByUid": "staff_attendant1",
            "diagnosisNotes": "Fast charging restored and tested at 18W.",
            "partsUsed": [
                {
                    "productId": "prod_usb_board",
                    "inventoryId": "karatina-main__prod_usb_board",
                    "productName": "Tecno Camon / Spark Type-C Charging Sub-Board",
                    "quantity": 1,
                    "unitCost": 1400,
                }
            ],
            "estimatedCost": 1800,
            "finalCost": 2400,
            "paymentStatus": "unpaid",
            "paymentMethod": "credit",
            "mpesaRef": "",
            "createdAt": ts,
            "updatedAt": ts,
        },
    ]

    movements = [
        {
            "id": "mov_seed_init",
            "locationId": "karatina-main",
            "productId": "prod_gan65",
            "productName": "Anker 65W GaN Dual USB-C Fast Charger + Cable",
            "type": "stock_in",
            "quantityDelta": 18,
            "previousQty": 0,
            "newQty": 18,
            "referenceId": "OPENING-STOCK-2026",
            "note": "Initial Karatina Town storefront inventory seed",
            "performedByUid": "seed_script",
            "performedByName": "Localhost Seeder",
            "createdAt": ts,
        },
        {
            "id": "mov_seed_sale_1",
            "locationId": "karatina-main",
            "productId": "prod_gan65",
            "productName": "Anker 65W GaN Dual USB-C Fast Charger + Cable",
            "type": "sale_deduction",
            "quantityDelta": -1,
            "previousQty": 19,
            "newQty": 18,
            "referenceId": "NMA-2026-4101",
            "note": "POS sale (MPESA)",
            "performedByUid": "staff_attendant1",
            "performedByName": "Faith Muthoni",
            "createdAt": ts,
        },
    ]

    mpesa_transactions = [
        {
            "id": "mpesa_seed_1",
            "checkoutRequestId": "ws_CO_SEED_PAID_001",
            "merchantRequestId": "29115-34620561-1",
            "callbackToken": "seed_token_1",
            "phone": "254714223344",
            "amount": 3800,
            "accountReference": "NMA-4101",
            "transactionDesc": "Anker 65W GaN",
            "contextType": "sale",
            "referenceId": "sale_seed_mpesa_1",
            "initiatedByUid": "staff_attendant1",
            "initiatedByName": "Faith Muthoni",
            "status": "paid",
            "resultCode": 0,
            "resultDesc": "The service request is processed successfully.",
            "mpesaReceiptNumber": "UK84TEST01",
            "transactionDate": "20261213093000",
            "createdAt": now_ms - 1_800_000,
            "updatedAt": now_ms - 1_780_000,
        }
    ]

    return {
        "syncedAt": now_ms,
        "locations": locations,
        "products": products,
        "inventory": inventory,
        "sales": sales,
        "repairs": repairs,
        "movements": movements,
        "staffRoster": staff_roster,
        "staffDirectory": staff_directory,
        "pendingSync": [],
        "mpesaTransactions": mpesa_transactions,
    }


def _merge_by_id(existing: list[dict[str, Any]], incoming: list[dict[str, Any]], key: str = "id") -> list[dict[str, Any]]:
    seen = {str(item.get(key, "")).lower() for item in existing if isinstance(item, dict)}
    merged = list(existing)
    for item in incoming:
        ident = str(item.get(key, "")).lower()
        if ident and ident not in seen:
            merged.append(item)
            seen.add(ident)
    return merged


def seed_localhost_store(reset: bool = False, staff_password: str = "password123") -> dict[str, Any]:
    if len(staff_password) < 6:
        raise ValueError("Staff test password must be at least 6 characters.")

    fresh = build_seed_state(staff_password)

    if reset:
        final_state = fresh
    else:
        current = get_store_state()
        if not current.get("syncedAt") and not current.get("locations"):
            final_state = fresh
        else:
            final_state = {
                "syncedAt": max(int(current.get("syncedAt") or 0), int(fresh["syncedAt"])),
                "portalPinHash": current.get("portalPinHash"),
                "portalPinUpdatedAt": int(current.get("portalPinUpdatedAt") or 0),
                "locations": _merge_by_id(current.get("locations") or [], fresh["locations"]),
                "products": _merge_by_id(current.get("products") or [], fresh["products"]),
                "inventory": _merge_by_id(current.get("inventory") or [], fresh["inventory"]),
                "sales": _merge_by_id(current.get("sales") or [], fresh["sales"]),
                "repairs": _merge_by_id(current.get("repairs") or [], fresh["repairs"]),
                "movements": _merge_by_id(current.get("movements") or [], fresh["movements"]),
                "staffRoster": _merge_by_id(current.get("staffRoster") or [], fresh["staffRoster"], key="uid"),
                "staffDirectory": _merge_by_id(current.get("staffDirectory") or [], fresh["staffDirectory"], key="email"),
                "pendingSync": current.get("pendingSync") or [],
                "mpesaTransactions": _merge_by_id(current.get("mpesaTransactions") or [], fresh["mpesaTransactions"]),
            }

    return replace_store_state(final_state)


def print_summary(state: dict[str, Any], password_hint: str | None = None) -> None:
    target = "PostgreSQL (DATABASE_URL)" if is_postgres_configured() else str(STORE_FILE)
    print(f"Store target: {target}")
    print(f"  Locations:          {len(state.get('locations', []))}")
    print(f"  Products:           {len(state.get('products', []))}")
    print(f"  Inventory records:  {len(state.get('inventory', []))}")
    print(f"  Sales orders:       {len(state.get('sales', []))}")
    print(f"  Repair tickets:     {len(state.get('repairs', []))}")
    print(f"  M-Pesa records:     {len(state.get('mpesaTransactions', []))}")
    print(f"  Staff directory:    {len(state.get('staffDirectory', []))}")
    print("\nLocalhost Staff Login Test Accounts:")
    for member in state.get("staffDirectory", []):
        if member.get("role") == "owner":
            print(f"  - [owner]      {member.get('email')} (Google Sign-In)")
        else:
            uname = member.get("username") or member.get("email")
            pw_note = f" / password: {password_hint}" if password_hint else ""
            print(
                f"  - [{member.get('role'):<10}] username: {uname:<12} branch: {member.get('locationId')}{pw_note}"
            )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Seed PostgreSQL (when DATABASE_URL is set) or .data/pos-store.json for Ndei Mobile POS testing."
    )
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Reset existing store data completely before seeding.",
    )
    parser.add_argument(
        "--summary",
        action="store_true",
        help="Print current store summary without modifying data.",
    )
    parser.add_argument(
        "--password",
        default="password123",
        help="Password to assign to seeded attendant/technician test accounts (default: password123).",
    )
    args = parser.parse_args()

    if args.summary:
        if not is_postgres_configured() and not STORE_FILE.exists():
            print(f"No local store found at {STORE_FILE}. Run `python3 seed/seed.py` first.")
            return 1
        data = get_store_state()
        print_summary(data)
        return 0

    state = seed_localhost_store(reset=args.reset, staff_password=args.password)
    print("POS store seeded successfully.")
    print_summary(state, password_hint=args.password)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
