-- SQLite schema for one store. Product and transaction records are retained
-- for history; products are archived by setting active = 0.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS custom_roles (
    custom_role_id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    permissions TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
    user_id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    staff_id TEXT COLLATE NOCASE UNIQUE,
    phone TEXT,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'storekeeper', 'cashier')),
    custom_role_id INTEGER REFERENCES custom_roles(custom_role_id) ON DELETE RESTRICT,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    last_login_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_audit_log (
    audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_user_id INTEGER NOT NULL REFERENCES users(user_id),
    target_name TEXT NOT NULL,
    actor_user_id INTEGER REFERENCES users(user_id),
    actor_name TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('created', 'updated', 'deactivated', 'reactivated', 'password_changed')),
    changed_fields TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TRIGGER IF NOT EXISTS user_audit_log_no_update
BEFORE UPDATE ON user_audit_log
BEGIN
    SELECT RAISE(ABORT, 'User audit history cannot be changed');
END;

CREATE TRIGGER IF NOT EXISTS user_audit_log_no_delete
BEFORE DELETE ON user_audit_log
BEGIN
    SELECT RAISE(ABORT, 'User audit history cannot be deleted');
END;

CREATE TABLE IF NOT EXISTS categories (
    category_id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS suppliers (
    supplier_id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    email TEXT
);

CREATE TABLE IF NOT EXISTS products (
    product_id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    sku TEXT UNIQUE,
    barcode_value TEXT UNIQUE,
    description TEXT,
    brand TEXT,
    production_date TEXT,
    expiry_date TEXT,
    image_path TEXT,
    category_id INTEGER REFERENCES categories(category_id),
    supplier_id INTEGER REFERENCES suppliers(supplier_id) ON DELETE SET NULL,
    unit_price REAL NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
    quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    reorder_level INTEGER NOT NULL DEFAULT 5 CHECK (reorder_level >= 0),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A blank barcode is replaced with INV plus the eight-digit product id.
CREATE TRIGGER IF NOT EXISTS products_generate_barcode
AFTER INSERT ON products
WHEN NEW.barcode_value IS NULL OR trim(NEW.barcode_value) = ''
BEGIN
    UPDATE products
    SET barcode_value = 'INV' || printf('%08d', NEW.product_id)
    WHERE product_id = NEW.product_id;
END;

CREATE TABLE IF NOT EXISTS stock_transactions (
    transaction_id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(product_id),
    type TEXT NOT NULL CHECK (type IN ('IN', 'OUT', 'ADJUST')),
    quantity INTEGER NOT NULL CHECK (quantity >= 0),
    balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
    user_id INTEGER NOT NULL REFERENCES users(user_id),
    note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Stock history is append-only. Correct mistakes with a new transaction.
CREATE TRIGGER IF NOT EXISTS stock_transactions_no_update
BEFORE UPDATE ON stock_transactions
BEGIN
    SELECT RAISE(ABORT, 'Stock transaction history cannot be changed');
END;

CREATE TRIGGER IF NOT EXISTS stock_transactions_no_delete
BEFORE DELETE ON stock_transactions
BEGIN
    SELECT RAISE(ABORT, 'Stock transaction history cannot be deleted');
END;

CREATE TABLE IF NOT EXISTS sales (
    sale_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(user_id),
    total REAL NOT NULL CHECK (total >= 0),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sale_items (
    sale_item_id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL REFERENCES sales(sale_id),
    product_id INTEGER NOT NULL REFERENCES products(product_id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    price REAL NOT NULL CHECK (price >= 0)
);

CREATE TABLE IF NOT EXISTS alerts (
    alert_id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(product_id),
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'resolved')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_products_active_name
    ON products(active, name);
CREATE INDEX IF NOT EXISTS idx_user_audit_target_date
    ON user_audit_log(target_user_id, audit_id DESC);
CREATE INDEX IF NOT EXISTS idx_products_barcode
    ON products(barcode_value);
CREATE INDEX IF NOT EXISTS idx_stock_transactions_product_date
    ON stock_transactions(product_id, created_at);
CREATE INDEX IF NOT EXISTS idx_alerts_status
    ON alerts(status);
CREATE INDEX IF NOT EXISTS idx_sales_created_at
    ON sales(created_at);
