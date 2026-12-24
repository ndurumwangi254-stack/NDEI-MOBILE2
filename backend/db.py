from __future__ import annotations

import json
import os
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

BACKEND_DIR = Path(__file__).resolve().parent
SCHEMA_PATH = BACKEND_DIR / "schema.sql"

_pool_lock = threading.Lock()
_pool: Any = None
_schema_initialized = False


class DatabaseError(RuntimeError):
    """Sanitized database error safe to surface to API handlers."""


def _build_dsn() -> str | None:
    raw_url = (os.environ.get("DATABASE_URL") or "").strip()
    if raw_url:
        # Render / Heroku sometimes provide postgres:// which psycopg2 prefers as postgresql://
        if raw_url.startswith("postgres://"):
            raw_url = "postgresql://" + raw_url[len("postgres://") :]
        parsed = urlparse(raw_url)
        query = dict(parse_qsl(parsed.query, keep_blank_values=True))
        pg_ssl = (os.environ.get("PGSSLMODE") or "").strip()
        if pg_ssl and "sslmode" not in query:
            query["sslmode"] = pg_ssl
        elif "sslmode" not in query and parsed.hostname not in (
            None,
            "localhost",
            "127.0.0.1",
            "::1",
        ):
            query["sslmode"] = "require"
        return urlunparse(parsed._replace(query=urlencode(query)))

    host = (os.environ.get("PGHOST") or "").strip()
    db = (os.environ.get("PGDATABASE") or "").strip()
    user = (os.environ.get("PGUSER") or "").strip()
    if not (host and db and user):
        return None
    return ""  # Indicates discrete PG* env vars are configured


def is_postgres_configured() -> bool:
    return _build_dsn() is not None


def _get_pool() -> Any:
    global _pool
    if _pool is not None:
        return _pool
    with _pool_lock:
        if _pool is not None:
            return _pool
        try:
            from psycopg2 import pool as pg_pool
        except ImportError as exc:
            raise DatabaseError(
                "PostgreSQL driver (psycopg2-binary) is not installed. Run `pip install -r backend/requirements.txt`."
            ) from exc

        dsn = _build_dsn()
        if dsn is None:
            raise DatabaseError("PostgreSQL is not configured.")

        try:
            if dsn:
                _pool = pg_pool.ThreadedConnectionPool(minconn=1, maxconn=8, dsn=dsn)
            else:
                kwargs: dict[str, Any] = {
                    "host": os.environ["PGHOST"].strip(),
                    "port": int(os.environ.get("PGPORT") or "5432"),
                    "dbname": os.environ["PGDATABASE"].strip(),
                    "user": os.environ["PGUSER"].strip(),
                    "password": os.environ.get("PGPASSWORD", ""),
                }
                pg_ssl = (os.environ.get("PGSSLMODE") or "").strip()
                if pg_ssl:
                    kwargs["sslmode"] = pg_ssl
                _pool = pg_pool.ThreadedConnectionPool(minconn=1, maxconn=8, **kwargs)
        except Exception as exc:
            print(f"PostgreSQL pool initialization failed: {exc}", flush=True)
            raise DatabaseError("Unable to connect to the PostgreSQL database.") from exc
        return _pool


def _ensure_schema(conn: Any) -> None:
    global _schema_initialized
    if _schema_initialized:
        return
    with _pool_lock:
        if _schema_initialized:
            return
        sql = SCHEMA_PATH.read_text(encoding="utf-8")
        with conn.cursor() as cur:
            cur.execute(sql)
        conn.commit()
        _schema_initialized = True


@contextmanager
def get_connection() -> Iterator[Any]:
    p = _get_pool()
    try:
        conn = p.getconn()
    except Exception as exc:
        print(f"PostgreSQL connection checkout failed: {exc}", flush=True)
        raise DatabaseError("Database connection temporarily unavailable.") from exc

    try:
        _ensure_schema(conn)
        yield conn
        conn.commit()
    except DatabaseError:
        try:
            conn.rollback()
        except Exception:
            pass
        raise
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        print(f"PostgreSQL query error: {exc}", flush=True)
        raise DatabaseError("A database error occurred while processing the request.") from exc
    finally:
        try:
            p.putconn(conn)
        except Exception:
            pass


def _ts_to_ms(value: Any, fallback_ms: int) -> int:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return int(value)
    if isinstance(value, dict) and isinstance(value.get("seconds"), (int, float)):
        secs = float(value["seconds"])
        nanos = float(value.get("nanoseconds") or 0)
        return int(secs * 1000 + nanos / 1_000_000)
    return fallback_ms


def _to_float(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _to_int(value: Any) -> int:
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def _j(value: Any) -> str:
    return json.dumps(value)


def load_full_state_from_pg(conn: Any, default_state: dict[str, Any]) -> dict[str, Any]:
    state = dict(default_state)
    with conn.cursor() as cur:
        cur.execute("SELECT value_json FROM pos_meta WHERE key = 'syncedAt'")
        row = cur.fetchone()
        if row and isinstance(row[0], (int, float)):
            state["syncedAt"] = int(row[0])
        elif row and isinstance(row[0], dict):
            state["syncedAt"] = int(row[0].get("value") or 0)

        cur.execute("SELECT value_json FROM pos_meta WHERE key = 'portalPin'")
        pin_row = cur.fetchone()
        if pin_row and isinstance(pin_row[0], dict):
            raw_hash = pin_row[0].get("hash")
            state["portalPinHash"] = str(raw_hash) if isinstance(raw_hash, str) and raw_hash else None
            raw_updated = pin_row[0].get("updatedAt")
            state["portalPinUpdatedAt"] = (
                int(raw_updated) if isinstance(raw_updated, (int, float)) else 0
            )

        cur.execute("SELECT data FROM locations ORDER BY id ASC")
        state["locations"] = [r[0] for r in cur.fetchall() if isinstance(r[0], dict)]

        cur.execute("SELECT data FROM products ORDER BY id ASC")
        state["products"] = [r[0] for r in cur.fetchall() if isinstance(r[0], dict)]

        cur.execute("SELECT data FROM inventory ORDER BY id ASC")
        state["inventory"] = [r[0] for r in cur.fetchall() if isinstance(r[0], dict)]

        cur.execute("SELECT data FROM sales ORDER BY created_at_ms DESC, id DESC")
        state["sales"] = [r[0] for r in cur.fetchall() if isinstance(r[0], dict)]

        cur.execute("SELECT data FROM repairs ORDER BY created_at_ms DESC, id DESC")
        state["repairs"] = [r[0] for r in cur.fetchall() if isinstance(r[0], dict)]

        cur.execute("SELECT data FROM movements ORDER BY created_at_ms DESC, id DESC")
        state["movements"] = [r[0] for r in cur.fetchall() if isinstance(r[0], dict)]

        cur.execute("SELECT data FROM staff_roster ORDER BY uid ASC")
        state["staffRoster"] = [r[0] for r in cur.fetchall() if isinstance(r[0], dict)]

        cur.execute("SELECT data FROM staff_directory ORDER BY email ASC")
        state["staffDirectory"] = [r[0] for r in cur.fetchall() if isinstance(r[0], dict)]

        cur.execute("SELECT data FROM pending_sync ORDER BY created_at_ms ASC, sync_id ASC")
        state["pendingSync"] = [r[0] for r in cur.fetchall() if isinstance(r[0], dict)]

        cur.execute(
            "SELECT data FROM mpesa_transactions ORDER BY created_at_ms DESC LIMIT 200"
        )
        state["mpesaTransactions"] = [r[0] for r in cur.fetchall() if isinstance(r[0], dict)]

    return state


def save_full_state_to_pg(conn: Any, state: dict[str, Any]) -> None:
    now_ms = int(time.time() * 1000)
    synced_at = _ts_to_ms(state.get("syncedAt"), 0)

    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO pos_meta (key, value_json, updated_at)
            VALUES ('syncedAt', %s::jsonb, %s)
            ON CONFLICT (key) DO UPDATE
                SET value_json = EXCLUDED.value_json,
                    updated_at = EXCLUDED.updated_at
            """,
            (_j(synced_at), now_ms),
        )

        portal_pin_payload = {
            "hash": state.get("portalPinHash") or None,
            "updatedAt": _ts_to_ms(state.get("portalPinUpdatedAt"), 0),
        }
        cur.execute(
            """
            INSERT INTO pos_meta (key, value_json, updated_at)
            VALUES ('portalPin', %s::jsonb, %s)
            ON CONFLICT (key) DO UPDATE
                SET value_json = EXCLUDED.value_json,
                    updated_at = EXCLUDED.updated_at
            """,
            (_j(portal_pin_payload), now_ms),
        )

        # Replace each collection atomically inside the caller's transaction
        cur.execute("DELETE FROM locations")
        for loc in state.get("locations") or []:
            if not isinstance(loc, dict) or not loc.get("id"):
                continue
            cur.execute(
                """
                INSERT INTO locations (id, name, town, active, data, updated_at)
                VALUES (%s, %s, %s, %s, %s::jsonb, %s)
                ON CONFLICT (id) DO UPDATE
                    SET name = EXCLUDED.name,
                        town = EXCLUDED.town,
                        active = EXCLUDED.active,
                        data = EXCLUDED.data,
                        updated_at = EXCLUDED.updated_at
                """,
                (
                    str(loc["id"]),
                    str(loc.get("name") or ""),
                    str(loc.get("town") or ""),
                    bool(loc.get("active", True)),
                    _j(loc),
                    _ts_to_ms(loc.get("updatedAt"), now_ms),
                ),
            )

        cur.execute("DELETE FROM products")
        for prod in state.get("products") or []:
            if not isinstance(prod, dict) or not prod.get("id"):
                continue
            cur.execute(
                """
                INSERT INTO products (id, sku, barcode, name, category, brand, cost_price, selling_price, active, data, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s)
                ON CONFLICT (id) DO UPDATE
                    SET sku = EXCLUDED.sku,
                        barcode = EXCLUDED.barcode,
                        name = EXCLUDED.name,
                        category = EXCLUDED.category,
                        brand = EXCLUDED.brand,
                        cost_price = EXCLUDED.cost_price,
                        selling_price = EXCLUDED.selling_price,
                        active = EXCLUDED.active,
                        data = EXCLUDED.data,
                        updated_at = EXCLUDED.updated_at
                """,
                (
                    str(prod["id"]),
                    str(prod.get("sku") or ""),
                    str(prod.get("barcode") or ""),
                    str(prod.get("name") or ""),
                    str(prod.get("category") or ""),
                    str(prod.get("brand") or ""),
                    _to_float(prod.get("costPrice")),
                    _to_float(prod.get("sellingPrice")),
                    bool(prod.get("active", True)),
                    _j(prod),
                    _ts_to_ms(prod.get("updatedAt"), now_ms),
                ),
            )

        cur.execute("DELETE FROM inventory")
        for inv in state.get("inventory") or []:
            if not isinstance(inv, dict) or not inv.get("id"):
                continue
            cur.execute(
                """
                INSERT INTO inventory (id, location_id, product_id, quantity, data, updated_at)
                VALUES (%s, %s, %s, %s, %s::jsonb, %s)
                ON CONFLICT (id) DO UPDATE
                    SET location_id = EXCLUDED.location_id,
                        product_id = EXCLUDED.product_id,
                        quantity = EXCLUDED.quantity,
                        data = EXCLUDED.data,
                        updated_at = EXCLUDED.updated_at
                """,
                (
                    str(inv["id"]),
                    str(inv.get("locationId") or ""),
                    str(inv.get("productId") or ""),
                    _to_int(inv.get("quantity")),
                    _j(inv),
                    _ts_to_ms(inv.get("updatedAt"), now_ms),
                ),
            )

        cur.execute("DELETE FROM sales")
        for sale in state.get("sales") or []:
            if not isinstance(sale, dict) or not sale.get("id"):
                continue
            created_ms = _ts_to_ms(sale.get("createdAt"), now_ms)
            cur.execute(
                """
                INSERT INTO sales (id, receipt_number, location_id, attendant_uid, payment_status, order_status, total_amount, data, created_at_ms, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s)
                ON CONFLICT (id) DO UPDATE
                    SET receipt_number = EXCLUDED.receipt_number,
                        location_id = EXCLUDED.location_id,
                        attendant_uid = EXCLUDED.attendant_uid,
                        payment_status = EXCLUDED.payment_status,
                        order_status = EXCLUDED.order_status,
                        total_amount = EXCLUDED.total_amount,
                        data = EXCLUDED.data,
                        created_at_ms = EXCLUDED.created_at_ms,
                        updated_at = EXCLUDED.updated_at
                """,
                (
                    str(sale["id"]),
                    str(sale.get("receiptNumber") or ""),
                    str(sale.get("locationId") or ""),
                    str(sale.get("attendantUid") or ""),
                    str(sale.get("paymentStatus") or "paid"),
                    str(sale.get("orderStatus") or "completed"),
                    _to_float(sale.get("totalAmount")),
                    _j(sale),
                    created_ms,
                    _ts_to_ms(sale.get("updatedAt"), created_ms),
                ),
            )

        cur.execute("DELETE FROM repairs")
        for rep in state.get("repairs") or []:
            if not isinstance(rep, dict) or not rep.get("id"):
                continue
            created_ms = _ts_to_ms(rep.get("createdAt"), now_ms)
            cur.execute(
                """
                INSERT INTO repairs (id, ticket_number, location_id, assigned_technician_uid, status, payment_status, data, created_at_ms, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s)
                ON CONFLICT (id) DO UPDATE
                    SET ticket_number = EXCLUDED.ticket_number,
                        location_id = EXCLUDED.location_id,
                        assigned_technician_uid = EXCLUDED.assigned_technician_uid,
                        status = EXCLUDED.status,
                        payment_status = EXCLUDED.payment_status,
                        data = EXCLUDED.data,
                        created_at_ms = EXCLUDED.created_at_ms,
                        updated_at = EXCLUDED.updated_at
                """,
                (
                    str(rep["id"]),
                    str(rep.get("ticketNumber") or ""),
                    str(rep.get("locationId") or ""),
                    str(rep.get("assignedTechnicianUid") or ""),
                    str(rep.get("status") or "received"),
                    str(rep.get("paymentStatus") or "unpaid"),
                    _j(rep),
                    created_ms,
                    _ts_to_ms(rep.get("updatedAt"), created_ms),
                ),
            )

        cur.execute("DELETE FROM movements")
        for mov in state.get("movements") or []:
            if not isinstance(mov, dict) or not mov.get("id"):
                continue
            cur.execute(
                """
                INSERT INTO movements (id, location_id, product_id, movement_type, quantity_delta, reference_id, data, created_at_ms)
                VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s)
                ON CONFLICT (id) DO UPDATE
                    SET location_id = EXCLUDED.location_id,
                        product_id = EXCLUDED.product_id,
                        movement_type = EXCLUDED.movement_type,
                        quantity_delta = EXCLUDED.quantity_delta,
                        reference_id = EXCLUDED.reference_id,
                        data = EXCLUDED.data,
                        created_at_ms = EXCLUDED.created_at_ms
                """,
                (
                    str(mov["id"]),
                    str(mov.get("locationId") or ""),
                    str(mov.get("productId") or ""),
                    str(mov.get("type") or ""),
                    _to_int(mov.get("quantityDelta")),
                    str(mov.get("referenceId") or ""),
                    _j(mov),
                    _ts_to_ms(mov.get("createdAt"), now_ms),
                ),
            )

        cur.execute("DELETE FROM staff_roster")
        for r in state.get("staffRoster") or []:
            if not isinstance(r, dict) or not r.get("uid"):
                continue
            cur.execute(
                """
                INSERT INTO staff_roster (uid, role, location_id, active, data, updated_at)
                VALUES (%s, %s, %s, %s, %s::jsonb, %s)
                ON CONFLICT (uid) DO UPDATE
                    SET role = EXCLUDED.role,
                        location_id = EXCLUDED.location_id,
                        active = EXCLUDED.active,
                        data = EXCLUDED.data,
                        updated_at = EXCLUDED.updated_at
                """,
                (
                    str(r["uid"]),
                    str(r.get("role") or ""),
                    str(r.get("locationId") or ""),
                    bool(r.get("active", True)),
                    _j(r),
                    _ts_to_ms(r.get("updatedAt"), now_ms),
                ),
            )

        cur.execute("DELETE FROM staff_directory")
        for m in state.get("staffDirectory") or []:
            if not isinstance(m, dict) or not m.get("email"):
                continue
            email_lower = str(m["email"]).strip().lower()
            cur.execute(
                """
                INSERT INTO staff_directory (email, username, uid, role, location_id, active, password_hash, data, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s)
                ON CONFLICT (email) DO UPDATE
                    SET username = EXCLUDED.username,
                        uid = EXCLUDED.uid,
                        role = EXCLUDED.role,
                        location_id = EXCLUDED.location_id,
                        active = EXCLUDED.active,
                        password_hash = EXCLUDED.password_hash,
                        data = EXCLUDED.data,
                        updated_at = EXCLUDED.updated_at
                """,
                (
                    email_lower,
                    str(m.get("username") or ""),
                    str(m.get("uid") or ""),
                    str(m.get("role") or ""),
                    str(m.get("locationId") or ""),
                    bool(m.get("active", True)),
                    str(m["passwordHash"]) if m.get("passwordHash") else None,
                    _j(m),
                    _ts_to_ms(m.get("updatedAt"), now_ms),
                ),
            )

        cur.execute("DELETE FROM pending_sync")
        for idx, op in enumerate(state.get("pendingSync") or []):
            if not isinstance(op, dict) or not op.get("syncId"):
                continue
            cur.execute(
                """
                INSERT INTO pending_sync (sync_id, kind, data, created_at_ms)
                VALUES (%s, %s, %s::jsonb, %s)
                ON CONFLICT (sync_id) DO UPDATE
                    SET kind = EXCLUDED.kind,
                        data = EXCLUDED.data,
                        created_at_ms = EXCLUDED.created_at_ms
                """,
                (
                    str(op["syncId"]),
                    str(op.get("kind") or ""),
                    _j(op),
                    now_ms + idx,
                ),
            )

        cur.execute("DELETE FROM mpesa_transactions")
        for tx in (state.get("mpesaTransactions") or [])[:200]:
            if not isinstance(tx, dict) or not tx.get("checkoutRequestId"):
                continue
            created_ms = _ts_to_ms(tx.get("createdAt"), now_ms)
            cur.execute(
                """
                INSERT INTO mpesa_transactions (checkout_request_id, id, status, phone, amount, data, created_at_ms, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s::jsonb, %s, %s)
                ON CONFLICT (checkout_request_id) DO UPDATE
                    SET id = EXCLUDED.id,
                        status = EXCLUDED.status,
                        phone = EXCLUDED.phone,
                        amount = EXCLUDED.amount,
                        data = EXCLUDED.data,
                        created_at_ms = EXCLUDED.created_at_ms,
                        updated_at = EXCLUDED.updated_at
                """,
                (
                    str(tx["checkoutRequestId"]),
                    str(tx.get("id") or ""),
                    str(tx.get("status") or "pending"),
                    str(tx.get("phone") or ""),
                    _to_float(tx.get("amount")),
                    _j(tx),
                    created_ms,
                    _ts_to_ms(tx.get("updatedAt"), created_ms),
                ),
            )
