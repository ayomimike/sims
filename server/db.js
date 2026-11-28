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
  db.prepare(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES (?, ?, ?, ?)`,
  ).run('System Administrator', 'admin@example.com', passwordHash, 'admin');
}

module.exports = db;
