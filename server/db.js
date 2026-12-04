const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const databasePath = process.env.DB_PATH || path.join(__dirname, 'sims.db');
fs.mkdirSync(path.dirname(databasePath), { recursive: true });

const db = new Database(databasePath);

// SQLite does not enforce foreign keys unless each connection enables them.
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');

const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
db.exec(schema);

const userColumns = new Set(
  db.prepare('PRAGMA table_info(users)').all().map((column) => column.name),
);
for (const column of ['staff_id', 'phone', 'last_login_at', 'custom_role_id']) {
  if (!userColumns.has(column)) {
    const definition = column === 'custom_role_id'
      ? 'INTEGER REFERENCES custom_roles(custom_role_id) ON DELETE RESTRICT'
      : 'TEXT';
    db.exec(`ALTER TABLE users ADD COLUMN ${column} ${definition}`);
    if (column === 'staff_id') {
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_staff_id ON users(staff_id COLLATE NOCASE)');
    }
  }
}
db.exec('CREATE INDEX IF NOT EXISTS idx_users_custom_role_id ON users(custom_role_id)');

const productColumns = new Set(
  db.prepare('PRAGMA table_info(products)').all().map((column) => column.name),
);
for (const column of ['description', 'brand', 'production_date', 'expiry_date', 'image_path']) {
  if (!productColumns.has(column)) {
    db.exec(`ALTER TABLE products ADD COLUMN ${column} TEXT`);
  }
}

// Add the required starter administrator only when one does not already exist.
const adminExists = db
  .prepare('SELECT 1 FROM users WHERE email = ?')
  .get('admin@example.com');

if (!adminExists) {
  const isProduction = process.env.NODE_ENV === 'production'
    || Boolean(process.env.RAILWAY_ENVIRONMENT);
  const initialPassword = process.env.INITIAL_ADMIN_PASSWORD
    || (isProduction ? null : 'Admin@123');

  if (!initialPassword || (isProduction && initialPassword.length < 12)) {
    throw new Error(
      'Set INITIAL_ADMIN_PASSWORD to at least 12 characters before creating the first production administrator.',
    );
  }

  const passwordHash = bcrypt.hashSync(initialPassword, 12);
  const createAdmin = db.transaction(() => {
    const result = db.prepare(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES (?, ?, ?, ?)`,
    ).run('System Administrator', 'admin@example.com', passwordHash, 'admin');
    db.prepare(
      `INSERT INTO user_audit_log
         (target_user_id, target_name, actor_name, action, changed_fields)
       VALUES (?, ?, ?, 'created', ?)`,
    ).run(
      result.lastInsertRowid,
      'System Administrator',
      'System',
      JSON.stringify(['name', 'email', 'role', 'password']),
    );
  });
  createAdmin();
}

module.exports = db;
