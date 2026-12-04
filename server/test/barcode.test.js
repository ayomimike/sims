const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Use a throwaway database. These must be set before the server is loaded.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sims-test-'));
process.env.DB_PATH = path.join(directory, 'sims.db');
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-local-tests';
process.env.INITIAL_ADMIN_PASSWORD = 'Test-password-123';
process.env.NODE_ENV = 'test';

const { app } = require('../server');
const db = require('../db');

let server;
let baseUrl;
let token;

async function request(method, url, body) {
  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
  const login = await request('POST', '/auth/login', {
    email: 'admin@example.com',
    password: process.env.INITIAL_ADMIN_PASSWORD,
  });
  token = login.body.token;
});

test.after(() => {
  server.close();
  db.close();
  fs.rmSync(directory, { recursive: true, force: true });
});

test('create rejects a manually entered auto-format barcode', async () => {
  for (const code of ['INV00000002', '  INV00000002  ', 'INV123456789']) {
    const result = await request('POST', '/products', { name: 'Reserved', barcode_value: code });
    assert.equal(result.status, 400, code);
    assert.match(result.body.error, /reserved/);
  }
});

test('blank barcodes still get an auto code, and other codes are allowed', async () => {
  const blank = await request('POST', '/products', { name: 'Blank' });
  assert.equal(blank.status, 201);
  assert.match(blank.body.product.barcode_value, /^INV\d{8}$/);

  for (const code of ['ABC-123', 'INV123', 'INVOICE00000001']) {
    const result = await request('POST', '/products', { name: code, barcode_value: code });
    assert.equal(result.status, 201, code);
  }
});

test('edit keeps or restores the product\'s own auto code', async () => {
  const { body } = await request('POST', '/products', { name: 'Own code' });
  const { product_id: id, barcode_value: ownCode } = body.product;

  const unchanged = await request('PUT', `/products/${id}`, { name: 'Renamed', barcode_value: ownCode });
  assert.equal(unchanged.status, 200);

  await request('PUT', `/products/${id}`, { barcode_value: 'CUSTOM-1' });
  const restored = await request('PUT', `/products/${id}`, { barcode_value: ownCode });
  assert.equal(restored.status, 200);
});

test('edit rejects another auto-format code', async () => {
  const { body } = await request('POST', '/products', { name: 'Editor' });
  const result = await request('PUT', `/products/${body.product.product_id}`, {
    barcode_value: 'INV99999999',
  });
  assert.equal(result.status, 400);
  assert.match(result.body.error, /reserved/);
});

test('a clash saved before this fix can be edited, then renamed to unblock', async () => {
  const { body } = await request('POST', '/products', { name: 'Legacy' });
  const id = body.product.product_id;
  const clash = `INV${String(id + 1).padStart(8, '0')}`;
  db.prepare('UPDATE products SET barcode_value = ? WHERE product_id = ?').run(clash, id);

  const blocked = await request('POST', '/products', { name: 'Blocked' });
  assert.equal(blocked.status, 409);

  const edit = await request('PUT', `/products/${id}`, { name: 'Legacy edited', barcode_value: clash });
  assert.equal(edit.status, 200);
  const rename = await request('PUT', `/products/${id}`, { barcode_value: 'LEGACY-1' });
  assert.equal(rename.status, 200);

  const unblocked = await request('POST', '/products', { name: 'Unblocked' });
  assert.equal(unblocked.status, 201);
});
