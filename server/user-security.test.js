const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { once } = require('node:events');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'sims-user-security-'));
process.env.DB_PATH = path.join(temporaryDirectory, 'sims.db');
process.env.JWT_SECRET = 'user-security-test-secret';
process.env.INITIAL_ADMIN_PASSWORD = 'TemporaryTestPassword123!';
process.env.NODE_ENV = 'test';
delete process.env.RAILWAY_ENVIRONMENT;

const legacyDatabase = new Database(process.env.DB_PATH);
legacyDatabase.exec(`
  CREATE TABLE users (
    user_id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'storekeeper', 'cashier')),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);
legacyDatabase.prepare(
  `INSERT INTO users (name, email, password_hash, role)
   VALUES (?, ?, ?, ?)`,
).run(
  'Existing Storekeeper',
  'storekeeper@example.com',
  bcrypt.hashSync('ExistingStorePass123!', 12),
  'storekeeper',
);
legacyDatabase.close();

const { app } = require('./server');
const db = require('./db');
let server;
let baseUrl;
let adminAuthorization;

async function login(email, password) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return response;
}

async function adminRequest(route, options = {}) {
  return fetch(`${baseUrl}${route}`, {
    ...options,
    headers: {
      Authorization: adminAuthorization,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
}

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const response = await login('admin@example.com', process.env.INITIAL_ADMIN_PASSWORD);
  assert.equal(response.status, 200);
  const result = await response.json();
  adminAuthorization = `Bearer ${result.token}`;
});

after(async () => {
  if (server) {
    server.close();
    await once(server, 'close');
  }
  db.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

test('migrates existing user records and tracks successful sign-ins', async () => {
  const columns = new Set(db.prepare('PRAGMA table_info(users)').all().map((column) => column.name));
  for (const column of ['staff_id', 'phone', 'last_login_at']) {
    assert.ok(columns.has(column), `Missing migrated column: ${column}`);
  }
  assert.equal(
    db.prepare('SELECT name FROM users WHERE email = ?').get('storekeeper@example.com').name,
    'Existing Storekeeper',
  );

  const response = await adminRequest('/api/users');
  assert.equal(response.status, 200);
  const { users } = await response.json();
  const admin = users.find((user) => user.email === 'admin@example.com');
  assert.ok(admin.last_login_at);
  assert.equal(Object.hasOwn(admin, 'password_hash'), false);
});

test('records user creation, edits, password changes, and deactivation without secrets', async () => {
  const createResponse = await adminRequest('/api/users', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Amina Yusuf',
      email: 'amina@example.com',
      password: 'AminaInitialPassword123!',
      role: 'cashier',
      staff_id: 'SIMS-101',
      phone: '+2348012345678',
    }),
  });
  assert.equal(createResponse.status, 201);
  const { user } = await createResponse.json();
  assert.equal(user.staff_id, 'SIMS-101');
  assert.equal(user.phone, '+2348012345678');
  const userId = user.user_id;

  const duplicateStaffResponse = await adminRequest('/api/users', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Duplicate ID',
      email: 'duplicate@example.com',
      password: 'DuplicatePassword123!',
      role: 'cashier',
      staff_id: 'sims-101',
    }),
  });
  assert.equal(duplicateStaffResponse.status, 409);

  const editResponse = await adminRequest(`/api/users/${userId}`, {
    method: 'PUT',
    body: JSON.stringify({ role: 'storekeeper', phone: '+2348098765432' }),
  });
  assert.equal(editResponse.status, 200);

  const changePasswordResponse = await adminRequest('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({
      current: process.env.INITIAL_ADMIN_PASSWORD,
      next: 'AnotherTemporaryPassword456!',
    }),
  });
  assert.equal(changePasswordResponse.status, 200);

  const deactivateResponse = await adminRequest(`/api/users/${userId}`, { method: 'DELETE' });
  assert.equal(deactivateResponse.status, 200);

  const reactivateResponse = await adminRequest(`/api/users/${userId}`, {
    method: 'PUT',
    body: JSON.stringify({ active: true }),
  });
  assert.equal(reactivateResponse.status, 200);

  const auditResponse = await adminRequest(`/api/users/${userId}/audit`);
  assert.equal(auditResponse.status, 200);
  const { events } = await auditResponse.json();
  assert.deepEqual(events.map((event) => event.action), [
    'reactivated',
    'deactivated',
    'updated',
    'created',
  ]);
  assert.deepEqual(events[2].changed_fields, ['phone', 'role']);
  assert.ok(events[3].changed_fields.includes('password'));
  assert.ok(events[3].actor_user_id);
  const serializedEvents = JSON.stringify(events);
  assert.equal(serializedEvents.includes('AminaInitialPassword123!'), false);
  assert.equal(serializedEvents.includes('password_hash'), false);

  const adminUserId = db.prepare('SELECT user_id FROM users WHERE email = ?').get('admin@example.com').user_id;
  const adminAuditResponse = await adminRequest(`/api/users/${adminUserId}/audit`);
  assert.equal(adminAuditResponse.status, 200);
  const adminAudit = await adminAuditResponse.json();
  assert.ok(adminAudit.events.some((event) => event.action === 'password_changed'));

  const storekeeperLogin = await login('storekeeper@example.com', 'ExistingStorePass123!');
  assert.equal(storekeeperLogin.status, 200);
  const storekeeper = await storekeeperLogin.json();
  const forbiddenResponse = await fetch(`${baseUrl}/api/users/${userId}/audit`, {
    headers: { Authorization: `Bearer ${storekeeper.token}` },
  });
  assert.equal(forbiddenResponse.status, 403);
});

test('prevents changing or deleting audit history', () => {
  const event = db.prepare('SELECT audit_id FROM user_audit_log LIMIT 1').get();
  assert.ok(event);
  assert.throws(
    () => db.prepare('UPDATE user_audit_log SET actor_name = ? WHERE audit_id = ?').run('Changed', event.audit_id),
    /cannot be changed/i,
  );
  assert.throws(
    () => db.prepare('DELETE FROM user_audit_log WHERE audit_id = ?').run(event.audit_id),
    /cannot be deleted/i,
  );
});
