-- Ndei Mobile Accessories POS & Repair — PostgreSQL Schema
-- Automatically applied lazily on first database request when DATABASE_URL is set.

CREATE TABLE IF NOT EXISTS pos_meta (
    key TEXT PRIMARY KEY,
    value_json JSONB NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS locations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    town TEXT NOT NULL DEFAULT '',
    active BOOLEAN NOT NULL DEFAULT TRUE,
    data JSONB NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    sku TEXT NOT NULL DEFAULT '',
    barcode TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    brand TEXT NOT NULL DEFAULT '',
    cost_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
    selling_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    data JSONB NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_products_sku ON products (sku);
CREATE INDEX IF NOT EXISTS idx_products_barcode ON products (barcode);

CREATE TABLE IF NOT EXISTS inventory (
    id TEXT PRIMARY KEY,
    location_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 0,
    data JSONB NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inventory_loc_prod ON inventory (location_id, product_id);

CREATE TABLE IF NOT EXISTS sales (
    id TEXT PRIMARY KEY,
    receipt_number TEXT NOT NULL DEFAULT '',
    location_id TEXT NOT NULL,
    attendant_uid TEXT NOT NULL DEFAULT '',
    payment_status TEXT NOT NULL DEFAULT 'paid',
    order_status TEXT NOT NULL DEFAULT 'completed',
    total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    data JSONB NOT NULL,
    created_at_ms BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales (created_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_sales_location ON sales (location_id);

CREATE TABLE IF NOT EXISTS repairs (
    id TEXT PRIMARY KEY,
    ticket_number TEXT NOT NULL DEFAULT '',
    location_id TEXT NOT NULL,
    assigned_technician_uid TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'received',
    payment_status TEXT NOT NULL DEFAULT 'unpaid',
    data JSONB NOT NULL,
    created_at_ms BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_repairs_created_at ON repairs (created_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_repairs_tech ON repairs (assigned_technician_uid);

CREATE TABLE IF NOT EXISTS movements (
    id TEXT PRIMARY KEY,
    location_id TEXT NOT NULL DEFAULT '',
    product_id TEXT NOT NULL DEFAULT '',
    movement_type TEXT NOT NULL DEFAULT '',
    quantity_delta INTEGER NOT NULL DEFAULT 0,
    reference_id TEXT NOT NULL DEFAULT '',
    data JSONB NOT NULL,
    created_at_ms BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_movements_created_at ON movements (created_at_ms DESC);

CREATE TABLE IF NOT EXISTS staff_directory (
    email TEXT PRIMARY KEY,
    username TEXT NOT NULL DEFAULT '',
    uid TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL,
    location_id TEXT NOT NULL DEFAULT '',
    active BOOLEAN NOT NULL DEFAULT TRUE,
    password_hash TEXT,
    data JSONB NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_staff_directory_username ON staff_directory (LOWER(username));

CREATE TABLE IF NOT EXISTS staff_roster (
    uid TEXT PRIMARY KEY,
    role TEXT NOT NULL DEFAULT '',
    location_id TEXT NOT NULL DEFAULT '',
    active BOOLEAN NOT NULL DEFAULT TRUE,
    data JSONB NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS pending_sync (
    sync_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    data JSONB NOT NULL,
    created_at_ms BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pending_sync_created_at ON pending_sync (created_at_ms ASC);

CREATE TABLE IF NOT EXISTS mpesa_transactions (
    checkout_request_id TEXT PRIMARY KEY,
    id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    phone TEXT NOT NULL DEFAULT '',
    amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    data JSONB NOT NULL,
    created_at_ms BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mpesa_tx_created_at ON mpesa_transactions (created_at_ms DESC);
