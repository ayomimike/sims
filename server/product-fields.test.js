const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { once } = require('node:events');
const Database = require('better-sqlite3');

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'sims-product-fields-'));
process.env.DB_PATH = path.join(temporaryDirectory, 'sims.db');
process.env.JWT_SECRET = 'product-fields-test-secret';
process.env.INITIAL_ADMIN_PASSWORD = 'TemporaryTestPassword123!';
process.env.NODE_ENV = 'test';
delete process.env.RAILWAY_ENVIRONMENT;

const legacyDatabase = new Database(process.env.DB_PATH);
legacyDatabase.exec(`
  CREATE TABLE categories (
    category_id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
  );
  CREATE TABLE suppliers (
    supplier_id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    email TEXT
  );
  CREATE TABLE products (
    product_id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    sku TEXT UNIQUE,
    barcode_value TEXT UNIQUE,
    category_id INTEGER REFERENCES categories(category_id),
    supplier_id INTEGER REFERENCES suppliers(supplier_id) ON DELETE SET NULL,
    unit_price REAL NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
    quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    reorder_level INTEGER NOT NULL DEFAULT 5 CHECK (reorder_level >= 0),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  INSERT INTO products (name, unit_price) VALUES ('Existing product', 5);
`);
legacyDatabase.close();

const { app } = require('./server');
const db = require('./db');
let server;
let baseUrl;
let authorization;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'admin@example.com',
      password: process.env.INITIAL_ADMIN_PASSWORD,
    }),
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  authorization = `Bearer ${result.token}`;
});

after(async () => {
  if (server) {
    server.close();
    await once(server, 'close');
  }
  db.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

function authHeaders() {
  return { Authorization: authorization };
}

async function productRequest(method, route, body) {
  const response = await fetch(`${baseUrl}/api${route}`, {
    method,
    headers: {
      ...authHeaders(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  return { response, result: await response.json() };
}

test('adds product metadata columns without losing existing products', () => {
  const columns = new Set(db.prepare('PRAGMA table_info(products)').all().map((column) => column.name));
  for (const column of ['description', 'brand', 'production_date', 'expiry_date', 'image_path']) {
    assert.ok(columns.has(column), `Missing migrated column: ${column}`);
  }
  assert.equal(db.prepare('SELECT name FROM products WHERE product_id = 1').get().name, 'Existing product');
});

test('creates and edits product metadata and a persistent image', async () => {
  const imageBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const form = new FormData();
  form.set('name', 'Test product');
  form.set('description', 'A product description');
  form.set('brand', 'Test brand');
  form.set('production_date', '2025-01-02');
  form.set('expiry_date', '2027-01-02');
  form.set('unit_price', '12.5');
  form.set('quantity', '2');
  form.set('reorder_level', '1');
  form.append('image', new Blob([imageBytes], { type: 'image/png' }), 'test.png');

  const createResponse = await fetch(`${baseUrl}/api/products`, {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  });
  assert.equal(createResponse.status, 201);
  const { product } = await createResponse.json();
  assert.equal(product.description, 'A product description');
  assert.equal(product.brand, 'Test brand');
  assert.equal(product.production_date, '2025-01-02');
  assert.equal(product.expiry_date, '2027-01-02');
  assert.match(product.image_path, /^[0-9a-f-]+\.png$/);

  const imageResponse = await fetch(`${baseUrl}/product-images/${product.image_path}`);
  assert.equal(imageResponse.status, 200);
  assert.deepEqual(Buffer.from(await imageResponse.arrayBuffer()), imageBytes);

  const updateForm = new FormData();
  updateForm.set('name', product.name);
  updateForm.set('remove_image', 'true');
  const updateResponse = await fetch(`${baseUrl}/api/products/${product.product_id}`, {
    method: 'PUT',
    headers: authHeaders(),
    body: updateForm,
  });
  assert.equal(updateResponse.status, 200);
  const updated = await updateResponse.json();
  assert.equal(updated.product.image_path, null);
});

test('rejects expiry dates earlier than production dates', async () => {
  const form = new FormData();
  form.set('name', 'Invalid date product');
  form.set('unit_price', '10');
  form.set('production_date', '2026-04-15');
  form.set('expiry_date', '2026-04-14');

  const response = await fetch(`${baseUrl}/api/products`, {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Expiry date cannot be earlier/);
});

test('rejects unsupported product image formats', async () => {
  const form = new FormData();
  form.set('name', 'Unsupported image product');
  form.set('unit_price', '10');
  form.append('image', new Blob(['not an image'], { type: 'text/plain' }), 'notes.txt');

  const response = await fetch(`${baseUrl}/api/products`, {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /JPEG, PNG, or WebP/);
});

test('keeps JSON product creation compatible with the API', async () => {
  const response = await fetch(`${baseUrl}/api/products`, {
    method: 'POST',
    headers: {
      ...authHeaders(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ name: 'JSON product', unit_price: 4 }),
  });
  assert.equal(response.status, 201);
  const { product } = await response.json();
  assert.equal(product.description, null);
  assert.equal(product.image_path, null);
});

test('reserves generated barcode values while retaining automatic and custom barcodes', async () => {
  const nextId = db.prepare(
    'SELECT COALESCE(MAX(product_id), 0) + 1 AS next_id FROM products',
  ).get().next_id;
  const autoCode = `INV${String(nextId).padStart(8, '0')}`;

  const rejected = await productRequest('POST', '/products', {
    name: 'Reserved barcode',
    barcode_value: ` ${autoCode} `,
  });
  assert.equal(rejected.response.status, 400);
  assert.match(rejected.result.error, /reserved/);

  const generated = await productRequest('POST', '/products', { name: 'Automatic barcode' });
  assert.equal(generated.response.status, 201);
  assert.equal(generated.result.product.barcode_value, autoCode);

  const custom = await productRequest('POST', '/products', {
    name: 'Custom barcode',
    barcode_value: 'INV123',
  });
  assert.equal(custom.response.status, 201);
  assert.equal(custom.result.product.barcode_value, 'INV123');
});

test('allows keeping or restoring a product barcode but rejects another generated code', async () => {
  const created = await productRequest('POST', '/products', { name: 'Editable barcode' });
  assert.equal(created.response.status, 201);
  const { product_id: productId, barcode_value: ownCode } = created.result.product;

  const rejected = await productRequest('PUT', `/products/${productId}`, {
    barcode_value: 'INV99999999',
  });
  assert.equal(rejected.response.status, 400);

  const custom = await productRequest('PUT', `/products/${productId}`, {
    barcode_value: 'EDITABLE-1',
  });
  assert.equal(custom.response.status, 200);

  const restored = await productRequest('PUT', `/products/${productId}`, {
    barcode_value: ownCode,
  });
  assert.equal(restored.response.status, 200);
  assert.equal(restored.result.product.barcode_value, ownCode);
});

test('clearing a legacy generated-barcode clash lets automatic generation continue', async () => {
  const created = await productRequest('POST', '/products', { name: 'Legacy barcode clash' });
  assert.equal(created.response.status, 201);
  const productId = created.result.product.product_id;
  const nextId = db.prepare(
    'SELECT COALESCE(MAX(product_id), 0) + 1 AS next_id FROM products',
  ).get().next_id;
  const clash = `INV${String(nextId).padStart(8, '0')}`;
  db.prepare('UPDATE products SET barcode_value = ? WHERE product_id = ?').run(clash, productId);

  const blocked = await productRequest('POST', '/products', { name: 'Blocked product' });
  assert.equal(blocked.response.status, 409);

  const unchanged = await productRequest('PUT', `/products/${productId}`, {
    name: 'Legacy barcode clash edited',
    barcode_value: clash,
  });
  assert.equal(unchanged.response.status, 200);

  const renamed = await productRequest('PUT', `/products/${productId}`, {
    barcode_value: 'LEGACY-1',
  });
  assert.equal(renamed.response.status, 200);

  const unblocked = await productRequest('POST', '/products', { name: 'Unblocked product' });
  assert.equal(unblocked.response.status, 201);
  assert.equal(unblocked.result.product.barcode_value, clash);
});
