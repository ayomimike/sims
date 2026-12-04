const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { once } = require('node:events');
const Database = require('better-sqlite3');

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'sims-role-permissions-'));
process.env.DB_PATH = path.join(temporaryDirectory, 'sims.db');
process.env.JWT_SECRET = 'role-permissions-test-secret';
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
legacyDatabase.close();

const { app } = require('./server');
const db = require('./db');
let server;
let baseUrl;
let adminToken;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  adminToken = await login('admin@example.com', process.env.INITIAL_ADMIN_PASSWORD);
});

after(async () => {
  if (server) {
    server.close();
    await once(server, 'close');
  }
  db.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

async function request(method, route, token, body) {
  const response = await fetch(`${baseUrl}/api${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { response, result: await response.json() };
}

async function login(email, password) {
  const { response, result } = await request('POST', '/auth/login', '', { email, password });
  assert.equal(response.status, 200);
  return result.token;
}

test('migrates existing accounts and supports custom page-based roles', async () => {
  const columns = new Set(db.prepare('PRAGMA table_info(users)').all().map((column) => column.name));
  assert.ok(columns.has('custom_role_id'));

  const roleResponse = await request('POST', '/roles', adminToken, {
    name: 'Label manager',
    permissions: ['dashboard', 'labels'],
  });
  assert.equal(roleResponse.response.status, 201);
  const customRoleId = roleResponse.result.role.custom_role_id;

  const userResponse = await request('POST', '/users', adminToken, {
    name: 'Label manager',
    email: 'labels@example.com',
    password: 'TemporaryPassword123!',
    role: 'custom',
    custom_role_id: customRoleId,
  });
  assert.equal(userResponse.response.status, 201, JSON.stringify(userResponse.result));
  assert.equal(userResponse.result.user.role, 'custom');
  assert.deepEqual(userResponse.result.user.permissions, ['dashboard', 'labels']);

  const token = await login('labels@example.com', 'TemporaryPassword123!');
  const allowed = await request('GET', '/products', token);
  assert.equal(allowed.response.status, 200);
  const denied = await request('GET', '/reports/stock', token);
  assert.equal(denied.response.status, 403);
});

test('limits built-in Storekeeper permissions and enforces them on API routes', async () => {
  const userResponse = await request('POST', '/users', adminToken, {
    name: 'Storekeeper',
    email: 'storekeeper@example.com',
    password: 'TemporaryPassword123!',
    role: 'storekeeper',
  });
  assert.equal(userResponse.response.status, 201);

  const token = await login('storekeeper@example.com', 'TemporaryPassword123!');
  const account = await request('GET', '/auth/me', token);
  assert.deepEqual(account.result.user.permissions, [
    'dashboard', 'scan', 'stock-in', 'stock-out', 'labels', 'suppliers',
  ]);

  for (const route of ['/sales', '/reports/stock', '/alerts?status=new', '/auth/change-password']) {
    const method = route === '/auth/change-password' ? 'POST' : 'GET';
    const denied = await request(method, route, token, method === 'POST' ? {} : undefined);
    assert.equal(denied.response.status, 403, `${method} ${route} should be denied`);
  }
  assert.equal((await request('POST', '/products', token, {})).response.status, 403);
  assert.equal((await request('GET', '/products', token)).response.status, 200);
  assert.equal((await request('GET', '/dashboard', token)).response.status, 200);
  assert.equal((await request('GET', '/suppliers', token)).response.status, 200);
});

test('only administrators can create products or categories, including custom product managers', async () => {
  const roleResponse = await request('POST', '/roles', adminToken, {
    name: 'Product editor',
    permissions: ['dashboard', 'products'],
  });
  assert.equal(roleResponse.response.status, 201);

  const userResponse = await request('POST', '/users', adminToken, {
    name: 'Product editor',
    email: 'product-editor@example.com',
    password: 'TemporaryPassword123!',
    role: 'custom',
    custom_role_id: roleResponse.result.role.custom_role_id,
  });
  assert.equal(userResponse.response.status, 201);
  const token = await login('product-editor@example.com', 'TemporaryPassword123!');

  assert.equal((await request('POST', '/categories', token, { name: 'Drinks' })).response.status, 403);
  assert.equal((await request('POST', '/products', token, { name: 'Test product' })).response.status, 403);
});

test('custom user managers can only create users with their own role', async () => {
  const roleResponse = await request('POST', '/roles', adminToken, {
    name: 'Team coordinator',
    permissions: ['dashboard', 'users'],
  });
  assert.equal(roleResponse.response.status, 201);
  const customRoleId = roleResponse.result.role.custom_role_id;

  const userResponse = await request('POST', '/users', adminToken, {
    name: 'Coordinator',
    email: 'coordinator@example.com',
    password: 'TemporaryPassword123!',
    role: 'custom',
    custom_role_id: customRoleId,
  });
  assert.equal(userResponse.response.status, 201, JSON.stringify(userResponse.result));
  const token = await login('coordinator@example.com', 'TemporaryPassword123!');

  const teammate = await request('POST', '/users', token, {
    name: 'Another coordinator',
    email: 'coordinator-two@example.com',
    password: 'TemporaryPassword123!',
    role: 'custom',
    custom_role_id: customRoleId,
  });
  assert.equal(teammate.response.status, 201);

  const listedUsers = await request('GET', '/users', token);
  assert.equal(listedUsers.response.status, 200);
  assert.deepEqual(
    listedUsers.result.users.map((user) => user.email).sort(),
    ['coordinator@example.com', 'coordinator-two@example.com'].sort(),
  );

  const otherRole = await request('POST', '/roles', adminToken, {
    name: 'Sales assistant',
    permissions: ['sales'],
  });
  assert.equal(otherRole.response.status, 201);
  const outsider = await request('POST', '/users', adminToken, {
    name: 'Sales assistant',
    email: 'sales-assistant@example.com',
    password: 'TemporaryPassword123!',
    role: 'custom',
    custom_role_id: otherRole.result.role.custom_role_id,
  });
  assert.equal(outsider.response.status, 201);

  const crossRoleUpdate = await request(
    'PUT',
    `/users/${outsider.result.user.user_id}`,
    token,
    { name: 'Changed by coordinator' },
  );
  assert.equal(crossRoleUpdate.response.status, 403);

  const escalation = await request('POST', '/users', token, {
    name: 'Administrator',
    email: 'not-admin@example.com',
    password: 'TemporaryPassword123!',
    role: 'admin',
  });
  assert.equal(escalation.response.status, 403);

  const roleCreation = await request('POST', '/roles', token, {
    name: 'Privilege escalation',
    permissions: ['admin'],
  });
  assert.equal(roleCreation.response.status, 403);
});
