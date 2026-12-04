const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const db = require('./db');
const { router: authRouter, requireAuth } = require('./auth');
const { recordUserAudit } = require('./user-audit');
const {
  AVAILABLE_PAGES,
  canAccessRequest,
  parsePermissions,
  publicUser,
  requiredPagesForRequest,
} = require('./role-access');

const app = express();
const PORT = Number(process.env.PORT) || 4000;
const webDirectory = path.resolve(__dirname, '..', 'web');
const databasePath = process.env.DB_PATH || path.join(__dirname, 'sims.db');
const productImageDirectory = path.join(path.dirname(databasePath), 'product-images');
const USER_ROLES = ['admin', 'storekeeper', 'cashier'];
const productImageExtensions = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

fs.mkdirSync(productImageDirectory, { recursive: true });

const productImageUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, productImageDirectory),
    filename: (_req, file, callback) => {
      callback(null, `${randomUUID()}${productImageExtensions[file.mimetype]}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!productImageExtensions[file.mimetype]) {
      return callback(Object.assign(
        new Error('Product images must be JPEG, PNG, or WebP files.'),
        { status: 400 },
      ));
    }
    return callback(null, true);
  },
});

app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use('/api', authRouter);
app.get('/api/health', (req, res, next) => {
  try {
    db.prepare('SELECT 1 AS ok').get();
    return res.json({ status: 'ok' });
  } catch (error) {
    return next(error);
  }
});
app.use('/api', requireAuth);
app.use('/api', (req, res, next) => {
  if (!canAccessRequest(req.user, req)) {
    return res.status(403).json({ error: 'You do not have permission to access this feature.' });
  }
  return next();
});

function requireRoles(...roles) {
  return (req, res, next) => {
    if (roles.includes(req.user.role)
      || (req.user.role === 'custom'
        && requiredPagesForRequest(req)?.length
        && canAccessRequest(req.user, req))) {
      return next();
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have permission to do that.' });
    }
    return res.status(403).json({ error: 'You do not have permission to do that.' });
  };
}

function requireAdministrator(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Only an administrator can do that.' });
  }
  return next();
}

function sendDatabaseError(error, res, next) {
  if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
    return res.status(409).json({ error: 'A record with that code or name already exists.' });
  }
  if (error.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
    return res.status(400).json({ error: 'The selected related record does not exist.' });
  }
  if (error.code === 'SQLITE_CONSTRAINT_CHECK') {
    return res.status(400).json({ error: 'One or more values are outside the allowed range.' });
  }
  return next(error);
}

function validId(value) {
  return /^[1-9]\d*$/.test(String(value));
}

function validWholeNumber(value, minimum = 0) {
  return Number.isSafeInteger(value) && value >= minimum;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizeProductInput(body) {
  const normalized = { ...body };
  for (const field of ['category_id', 'supplier_id']) {
    if (normalized[field] === '') normalized[field] = null;
  }
  for (const field of ['unit_price', 'quantity', 'reorder_level', 'category_id', 'supplier_id']) {
    if (typeof normalized[field] === 'string' && normalized[field].trim()) {
      normalized[field] = Number(normalized[field]);
    }
  }
  for (const field of ['description', 'brand', 'production_date', 'expiry_date']) {
    if (normalized[field] === '') normalized[field] = null;
  }
  return normalized;
}

function uploadProductImage(req, res, next) {
  if (!req.is('multipart/form-data')) return next();
  return productImageUpload.single('image')(req, res, (error) => {
    if (error) return next(error);
    if (req.file) {
      req.productImagePersisted = false;
      res.once('finish', () => {
        if (req.productImagePersisted) return;
        fs.unlink(req.file.path, (unlinkError) => {
          if (unlinkError && unlinkError.code !== 'ENOENT') {
            console.error('Could not remove an unused product image:', unlinkError.message);
          }
        });
      });
    }
    return next();
  });
}

function removeProductImage(filename) {
  if (!filename || path.basename(filename) !== filename) return;
  fs.unlink(path.join(productImageDirectory, filename), (error) => {
    if (error && error.code !== 'ENOENT') {
      console.error('Could not remove an old product image:', error.message);
    }
  });
}

function updateLowStockAlert(productId, quantity, reorderLevel, productName) {
  const openAlert = db.prepare(
    "SELECT alert_id FROM alerts WHERE product_id = ? AND status = 'new' ORDER BY alert_id DESC LIMIT 1",
  ).get(productId);

  if (quantity <= reorderLevel && !openAlert) {
    db.prepare(
      "INSERT INTO alerts (product_id, message, status) VALUES (?, ?, 'new')",
    ).run(productId, `${productName} is low on stock (${quantity} remaining; reorder level ${reorderLevel}).`);
  } else if (quantity > reorderLevel && openAlert) {
    db.prepare(
      "UPDATE alerts SET status = 'resolved', resolved_at = datetime('now') WHERE product_id = ? AND status = 'new'",
    ).run(productId);
  } else if (quantity <= reorderLevel && openAlert) {
    db.prepare(
      'UPDATE alerts SET message = ? WHERE alert_id = ?',
    ).run(
      `${productName} is low on stock (${quantity} remaining; reorder level ${reorderLevel}).`,
      openAlert.alert_id,
    );
  }
}

// All stock mutations use this helper inside a database transaction.
function recordTransaction({ productId, type, quantity, userId, note }) {
  if (!['IN', 'OUT', 'ADJUST'].includes(type)) {
    throw Object.assign(new Error('type must be IN, OUT, or ADJUST.'), { status: 400 });
  }
  if (!validWholeNumber(quantity)) {
    throw Object.assign(new Error('quantity must be a whole number greater than or equal to zero.'), { status: 400 });
  }
  if (type !== 'ADJUST' && quantity < 1) {
    throw Object.assign(new Error('IN and OUT quantities must be greater than zero.'), { status: 400 });
  }

  const product = db.prepare(
    `SELECT product_id, name, quantity, reorder_level
     FROM products WHERE product_id = ? AND active = 1`,
  ).get(productId);
  if (!product) {
    throw Object.assign(new Error('Product not found.'), { status: 404 });
  }

  let newBalance;
  if (type === 'IN') {
    newBalance = product.quantity + quantity;
  } else if (type === 'OUT') {
    if (quantity > product.quantity) {
      throw Object.assign(new Error('There is not enough stock for this transaction.'), { status: 400 });
    }
    newBalance = product.quantity - quantity;
  } else {
    newBalance = quantity;
  }

  db.prepare(
    `UPDATE products
     SET quantity = ?, updated_at = datetime('now')
     WHERE product_id = ? AND active = 1`,
  ).run(newBalance, productId);

  db.prepare(
    `INSERT INTO stock_transactions (product_id, type, quantity, balance_after, user_id, note)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(productId, type, quantity, newBalance, userId, note || null);

  updateLowStockAlert(productId, newBalance, product.reorder_level, product.name);
  return { product_id: productId, quantity: newBalance };
}

// INV plus eight or more digits is reserved for the auto-generated barcodes
// created by the products_generate_barcode trigger in schema.sql.
const AUTO_BARCODE_PATTERN = /^INV\d{8,}$/;
const RESERVED_BARCODE_ERROR = 'Barcodes such as INV00000001 are reserved for auto-generated codes. '
  + 'Leave the field blank or use a different code.';

function autoBarcode(productId) {
  return `INV${String(productId).padStart(8, '0')}`;
}

function isReservedBarcode(value) {
  return typeof value === 'string' && AUTO_BARCODE_PATTERN.test(value.trim());
}

function productDetails(productId) {
  return db.prepare(
    `SELECT p.product_id, p.name, p.sku, p.barcode_value, p.category_id,
            c.name AS category_name, p.supplier_id, s.name AS supplier_name,
            p.description, p.brand, p.production_date, p.expiry_date, p.image_path,
            p.unit_price, p.quantity, p.reorder_level, p.created_at, p.updated_at
     FROM products p
     LEFT JOIN categories c ON c.category_id = p.category_id
     LEFT JOIN suppliers s ON s.supplier_id = p.supplier_id
     WHERE p.product_id = ? AND p.active = 1`,
  ).get(productId);
}

function productInputError(body, isUpdate = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return 'Send product details as a JSON object.';
  }
  if (!isUpdate && (typeof body.name !== 'string' || !body.name.trim())) {
    return 'Product name is required.';
  }
  if (isUpdate && Object.keys(body).length === 0) {
    return 'Enter at least one product field to update.';
  }
  if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim())) {
    return 'Product name must not be blank.';
  }
  if (body.sku !== undefined && body.sku !== null && typeof body.sku !== 'string') {
    return 'SKU must be text.';
  }
  if (body.barcode_value !== undefined && body.barcode_value !== null
    && typeof body.barcode_value !== 'string') {
    return 'Barcode must be text.';
  }
  if (body.description !== undefined && body.description !== null
    && (typeof body.description !== 'string' || body.description.length > 2000)) {
    return 'Description must be text no longer than 2,000 characters.';
  }
  if (body.brand !== undefined && body.brand !== null
    && (typeof body.brand !== 'string' || body.brand.length > 100)) {
    return 'Brand or manufacturer must be text no longer than 100 characters.';
  }
  for (const field of ['production_date', 'expiry_date']) {
    if (body[field] !== undefined && body[field] !== null && !validDate(body[field])) {
      return `${field === 'production_date' ? 'Production' : 'Expiry'} date must be a valid YYYY-MM-DD date.`;
    }
  }
  if (body.production_date && body.expiry_date && body.expiry_date < body.production_date) {
    return 'Expiry date cannot be earlier than the production date.';
  }
  if (body.category_id !== undefined && body.category_id !== null
    && !validWholeNumber(body.category_id, 1)) {
    return 'Category ID must be a positive whole number.';
  }
  if (body.supplier_id !== undefined && body.supplier_id !== null
    && !validWholeNumber(body.supplier_id, 1)) {
    return 'Supplier ID must be a positive whole number.';
  }
  if (body.unit_price !== undefined
    && (typeof body.unit_price !== 'number' || !Number.isFinite(body.unit_price) || body.unit_price < 0)) {
    return 'Unit price must be a non-negative number.';
  }
  if (body.reorder_level !== undefined && !validWholeNumber(body.reorder_level)) {
    return 'Reorder level must be a non-negative whole number.';
  }
  if (!isUpdate && body.quantity !== undefined && !validWholeNumber(body.quantity)) {
    return 'Opening quantity must be a non-negative whole number.';
  }
  if (isUpdate && body.quantity !== undefined) {
    return 'Use a stock transaction to change quantity.';
  }
  return null;
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

function reportDateFilters(query, column, parameters) {
  let where = '';
  if (query.from) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(query.from)) {
      return { error: 'from must use YYYY-MM-DD format.' };
    }
    parameters.push(query.from);
    where += ` AND date(${column}) >= ?`;
  }
  if (query.to) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(query.to)) {
      return { error: 'to must use YYYY-MM-DD format.' };
    }
    parameters.push(query.to);
    where += ` AND date(${column}) <= ?`;
  }
  return { where };
}

// Dashboard summary and chart data.
app.get('/api/dashboard', requireRoles('admin', 'storekeeper', 'cashier'), (req, res) => {
  const totals = db.prepare(
    `SELECT
       (SELECT COUNT(*) FROM products WHERE active = 1) AS products,
       (SELECT COALESCE(SUM(unit_price * quantity), 0) FROM products WHERE active = 1) AS stock_value,
       (SELECT COUNT(*) FROM products WHERE active = 1 AND quantity <= reorder_level) AS low_stock,
       (SELECT COUNT(*) FROM stock_transactions WHERE date(created_at, 'localtime') = date('now', 'localtime')) AS today_tx`,
  ).get();

  const movementRows = db.prepare(
    `SELECT date(created_at, 'localtime') AS day,
       SUM(CASE WHEN type = 'IN' THEN quantity ELSE 0 END) AS in_qty,
       SUM(CASE WHEN type = 'OUT' THEN quantity ELSE 0 END) AS out_qty
     FROM stock_transactions
     WHERE date(created_at, 'localtime') >= date('now', 'localtime', '-6 days')
     GROUP BY date(created_at, 'localtime')`,
  ).all();
  const movementByDay = new Map(movementRows.map((row) => [row.day, row]));
  const movement = [];
  for (let daysAgo = 6; daysAgo >= 0; daysAgo -= 1) {
    const day = db.prepare(
      "SELECT date('now', 'localtime', ? || ' days') AS day",
    ).get(String(-daysAgo)).day;
    movement.push(movementByDay.get(day) || { day, in_qty: 0, out_qty: 0 });
  }

  const topSelling = db.prepare(
    `SELECT p.name, SUM(si.quantity) AS sold
     FROM sale_items si
     JOIN products p ON p.product_id = si.product_id
     GROUP BY si.product_id ORDER BY sold DESC LIMIT 5`,
  ).all();
  const lowStock = db.prepare(
    `SELECT product_id, name, barcode_value, quantity, reorder_level
     FROM products WHERE active = 1 AND quantity <= reorder_level
     ORDER BY quantity, name LIMIT 10`,
  ).all();
  const recent = db.prepare(
    `SELECT t.transaction_id, t.type, t.quantity, t.balance_after, t.note,
            t.created_at, p.name AS product_name, u.name AS user_name
     FROM stock_transactions t
     JOIN products p ON p.product_id = t.product_id
     JOIN users u ON u.user_id = t.user_id
     ORDER BY t.transaction_id DESC LIMIT 10`,
  ).all();

  return res.json({
    totals,
    movement,
    top_selling: topSelling,
    low_stock: lowStock,
    recent,
  });
});

// Categories
app.get('/api/categories', (req, res) => {
  return res.json({
    categories: db.prepare('SELECT category_id, name FROM categories ORDER BY name').all(),
  });
});

app.post('/api/categories', requireAdministrator, (req, res, next) => {
  const { name } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Category name is required.' });
  }
  try {
    const result = db.prepare('INSERT INTO categories (name) VALUES (?)').run(name.trim());
    const category = db.prepare(
      'SELECT category_id, name FROM categories WHERE category_id = ?',
    ).get(result.lastInsertRowid);
    return res.status(201).json({ category });
  } catch (error) {
    return sendDatabaseError(error, res, next);
  }
});

// Suppliers
app.get('/api/suppliers', requireRoles('admin', 'storekeeper'), (req, res) => {
  return res.json({
    suppliers: db.prepare(
      'SELECT supplier_id, name, phone, email FROM suppliers ORDER BY name',
    ).all(),
  });
});

app.post('/api/suppliers', requireRoles('admin', 'storekeeper'), (req, res, next) => {
  const { name, phone = null, email = null } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Supplier name is required.' });
  }
  if (![phone, email].every((value) => value === null || typeof value === 'string')) {
    return res.status(400).json({ error: 'Supplier phone and email must be text.' });
  }
  try {
    const result = db.prepare(
      'INSERT INTO suppliers (name, phone, email) VALUES (?, ?, ?)',
    ).run(name.trim(), phone?.trim() || null, email?.trim() || null);
    const supplier = db.prepare(
      'SELECT supplier_id, name, phone, email FROM suppliers WHERE supplier_id = ?',
    ).get(result.lastInsertRowid);
    return res.status(201).json({ supplier });
  } catch (error) {
    return sendDatabaseError(error, res, next);
  }
});

app.put('/api/suppliers/:id', requireRoles('admin', 'storekeeper'), (req, res, next) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Supplier ID is invalid.' });
  const { name, phone = null, email = null } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Supplier name is required.' });
  }
  if (![phone, email].every((value) => value === null || typeof value === 'string')) {
    return res.status(400).json({ error: 'Supplier phone and email must be text.' });
  }
  try {
    const result = db.prepare(
      'UPDATE suppliers SET name = ?, phone = ?, email = ? WHERE supplier_id = ?',
    ).run(name.trim(), phone?.trim() || null, email?.trim() || null, Number(req.params.id));
    if (!result.changes) return res.status(404).json({ error: 'Supplier not found.' });
    return res.json({
      supplier: db.prepare(
        'SELECT supplier_id, name, phone, email FROM suppliers WHERE supplier_id = ?',
      ).get(Number(req.params.id)),
    });
  } catch (error) {
    return sendDatabaseError(error, res, next);
  }
});

app.delete('/api/suppliers/:id', requireRoles('admin'), (req, res, next) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Supplier ID is invalid.' });
  try {
    const result = db.prepare('DELETE FROM suppliers WHERE supplier_id = ?').run(Number(req.params.id));
    if (!result.changes) return res.status(404).json({ error: 'Supplier not found.' });
    return res.json({ message: 'Supplier deleted.' });
  } catch (error) {
    return sendDatabaseError(error, res, next);
  }
});

// Products
app.get('/api/products', (req, res) => {
  const { search, category_id: categoryId, status } = req.query;
  const conditions = ['p.active = 1'];
  const parameters = [];

  if (typeof search === 'string' && search.trim()) {
    conditions.push('(p.name LIKE ? OR p.brand LIKE ? OR p.description LIKE ? OR p.sku LIKE ? OR p.barcode_value LIKE ?)');
    const term = `%${search.trim()}%`;
    parameters.push(term, term, term, term, term);
  }
  if (categoryId !== undefined) {
    if (!validId(categoryId)) return res.status(400).json({ error: 'category_id is invalid.' });
    conditions.push('p.category_id = ?');
    parameters.push(Number(categoryId));
  }
  if (status !== undefined) {
    if (!['low', 'out', 'ok'].includes(status)) {
      return res.status(400).json({ error: 'status must be low, out, or ok.' });
    }
    if (status === 'low') conditions.push('p.quantity > 0 AND p.quantity <= p.reorder_level');
    if (status === 'out') conditions.push('p.quantity = 0');
    if (status === 'ok') conditions.push('p.quantity > p.reorder_level');
  }

  const products = db.prepare(
    `SELECT p.product_id, p.name, p.sku, p.barcode_value, p.category_id,
            c.name AS category_name, p.supplier_id, s.name AS supplier_name,
            p.unit_price, p.quantity, p.reorder_level, p.created_at, p.updated_at
     FROM products p
     LEFT JOIN categories c ON c.category_id = p.category_id
     LEFT JOIN suppliers s ON s.supplier_id = p.supplier_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY p.name`,
  ).all(...parameters);
  return res.json({ products });
});

app.get('/api/products/barcode/:code', (req, res) => {
  const product = db.prepare(
    `SELECT p.product_id, p.name, p.sku, p.barcode_value, p.category_id,
            c.name AS category_name, p.supplier_id, s.name AS supplier_name,
            p.unit_price, p.quantity, p.reorder_level
     FROM products p
     LEFT JOIN categories c ON c.category_id = p.category_id
     LEFT JOIN suppliers s ON s.supplier_id = p.supplier_id
     WHERE p.active = 1 AND (p.barcode_value = ? OR p.sku = ?)`,
  ).get(req.params.code, req.params.code);
  if (!product) return res.status(404).json({ error: 'No product has this code.' });
  return res.json({ product });
});

app.get('/api/products/:id', (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Product ID is invalid.' });
  const product = productDetails(Number(req.params.id));
  if (!product) return res.status(404).json({ error: 'Product not found.' });

  const transactions = db.prepare(
    `SELECT t.transaction_id, t.type, t.quantity, t.balance_after, t.note,
            t.created_at, u.name AS user_name
     FROM stock_transactions t
     JOIN users u ON u.user_id = t.user_id
     WHERE t.product_id = ?
     ORDER BY t.transaction_id DESC LIMIT 20`,
  ).all(Number(req.params.id));
  return res.json({ product, transactions });
});

app.post('/api/products', requireAdministrator, uploadProductImage, (req, res, next) => {
  const body = normalizeProductInput(req.body || {});
  delete body.remove_image;
  const validationError = productInputError(body);
  if (validationError) return res.status(400).json({ error: validationError });

  if (isReservedBarcode(body.barcode_value)) {
    return res.status(400).json({ error: RESERVED_BARCODE_ERROR });
  }

  const openingQuantity = body.quantity === undefined ? 0 : body.quantity;
  try {
    const createProduct = db.transaction(() => {
      const result = db.prepare(
        `INSERT INTO products
           (name, description, brand, production_date, expiry_date, image_path,
            sku, barcode_value, category_id, supplier_id, unit_price, quantity, reorder_level)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      ).run(
        body.name.trim(),
        body.description?.trim() || null,
        body.brand?.trim() || null,
        body.production_date || null,
        body.expiry_date || null,
        req.file?.filename || null,
        body.sku?.trim() || null,
        body.barcode_value?.trim() || null,
        body.category_id ?? null,
        body.supplier_id ?? null,
        body.unit_price ?? 0,
        body.reorder_level ?? 5,
      );
      const productId = Number(result.lastInsertRowid);
      if (openingQuantity > 0) {
        recordTransaction({
          productId,
          type: 'IN',
          quantity: openingQuantity,
          userId: req.user.user_id,
          note: 'Opening stock',
        });
      } else {
        const product = productDetails(productId);
        updateLowStockAlert(productId, 0, product.reorder_level, product.name);
      }
      return productDetails(productId);
    });

    const product = createProduct();
    if (req.file) req.productImagePersisted = true;
    return res.status(201).json({ product });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return sendDatabaseError(error, res, next);
  }
});

app.put('/api/products/:id', requireRoles('admin', 'storekeeper'), uploadProductImage, (req, res, next) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Product ID is invalid.' });
  const body = normalizeProductInput(req.body || {});
  const removeImage = body.remove_image === 'true' || body.remove_image === true;
  delete body.remove_image;
  if (req.file) body.image_path = req.file.filename;
  else if (removeImage) body.image_path = null;
  const validationError = productInputError(body, true);
  if (validationError) return res.status(400).json({ error: validationError });

  const allowedFields = {
    name: ['name', (value) => value.trim()],
    description: ['description', (value) => value?.trim() || null],
    brand: ['brand', (value) => value?.trim() || null],
    production_date: ['production_date', (value) => value || null],
    expiry_date: ['expiry_date', (value) => value || null],
    sku: ['sku', (value) => value?.trim() || null],
    barcode_value: ['barcode_value', (value) => value?.trim() || null],
    category_id: ['category_id', (value) => value],
    supplier_id: ['supplier_id', (value) => value],
    unit_price: ['unit_price', (value) => value],
    reorder_level: ['reorder_level', (value) => value],
  };
  const assignments = [];
  const values = [];
  for (const [field, [column, normalize]] of Object.entries(allowedFields)) {
    if (Object.hasOwn(body, field)) {
      assignments.push(`${column} = ?`);
      values.push(normalize(body[field]));
    }
  }
  if (req.file || removeImage) {
    assignments.push('image_path = ?');
    values.push(req.file?.filename || null);
  }
  if (assignments.length === 0) {
    return res.status(400).json({ error: 'Enter at least one supported product field to update.' });
  }
  assignments.push("updated_at = datetime('now')");
  values.push(Number(req.params.id));

  // Keep the existing auto-generated code or this product's current code.
  if (isReservedBarcode(body.barcode_value)) {
    const productId = Number(req.params.id);
    const barcode = body.barcode_value.trim();
    const existing = db.prepare(
      'SELECT barcode_value FROM products WHERE product_id = ? AND active = 1',
    ).get(productId);
    if (!existing) return res.status(404).json({ error: 'Product not found.' });
    if (barcode !== existing.barcode_value && barcode !== autoBarcode(productId)) {
      return res.status(400).json({ error: RESERVED_BARCODE_ERROR });
    }
  }

  try {
    let previousImagePath = null;
    const updateProduct = db.transaction(() => {
      const currentProduct = db.prepare(
        'SELECT image_path FROM products WHERE product_id = ? AND active = 1',
      ).get(Number(req.params.id));
      if (!currentProduct) return null;
      previousImagePath = currentProduct.image_path;
      const result = db.prepare(
        `UPDATE products SET ${assignments.join(', ')}
         WHERE product_id = ? AND active = 1`,
      ).run(...values);
      if (!result.changes) return null;
      const product = productDetails(Number(req.params.id));
      updateLowStockAlert(product.product_id, product.quantity, product.reorder_level, product.name);
      return productDetails(product.product_id);
    });
    const product = updateProduct();
    if (!product) return res.status(404).json({ error: 'Product not found.' });
    if (req.file) req.productImagePersisted = true;
    if (previousImagePath && previousImagePath !== product.image_path) {
      removeProductImage(previousImagePath);
    }
    return res.json({ product });
  } catch (error) {
    return sendDatabaseError(error, res, next);
  }
});

app.delete('/api/products/:id', requireRoles('admin'), (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Product ID is invalid.' });
  const result = db.prepare(
    `UPDATE products SET active = 0, updated_at = datetime('now')
     WHERE product_id = ? AND active = 1`,
  ).run(Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: 'Product not found.' });
  return res.json({ message: 'Product archived.' });
});

// Stock transactions
app.post('/api/transactions', requireRoles('admin', 'storekeeper'), (req, res, next) => {
  const { barcode, product_id: productId, type, quantity, note = null } = req.body || {};
  if ((productId === undefined) === (barcode === undefined)) {
    return res.status(400).json({ error: 'Provide either product_id or barcode.' });
  }
  if (productId !== undefined && !validId(productId)) {
    return res.status(400).json({ error: 'product_id must be a positive whole number.' });
  }
  if (barcode !== undefined && (typeof barcode !== 'string' || !barcode.trim())) {
    return res.status(400).json({ error: 'barcode must be non-empty text.' });
  }
  if (note !== null && typeof note !== 'string') {
    return res.status(400).json({ error: 'note must be text.' });
  }

  const product = productId !== undefined
    ? db.prepare('SELECT product_id FROM products WHERE product_id = ? AND active = 1').get(Number(productId))
    : db.prepare('SELECT product_id FROM products WHERE barcode_value = ? AND active = 1').get(barcode.trim());
  if (!product) return res.status(404).json({ error: 'Product not found.' });

  try {
    const createTransaction = db.transaction(() => recordTransaction({
      productId: product.product_id,
      type,
      quantity,
      userId: req.user.user_id,
      note,
    }));
    return res.status(201).json({ transaction: createTransaction() });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return sendDatabaseError(error, res, next);
  }
});

app.get('/api/transactions', requireRoles('admin', 'storekeeper'), (req, res) => {
  const parameters = [];
  let where = '';
  if (req.query.product_id !== undefined) {
    if (!validId(req.query.product_id)) {
      return res.status(400).json({ error: 'product_id is invalid.' });
    }
    where = 'WHERE t.product_id = ?';
    parameters.push(Number(req.query.product_id));
  }
  const limit = req.query.limit === undefined ? 100 : Number(req.query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    return res.status(400).json({ error: 'limit must be a whole number from 1 to 500.' });
  }
  parameters.push(limit);
  const transactions = db.prepare(
    `SELECT t.transaction_id, t.product_id, p.name AS product_name,
            p.barcode_value, t.type, t.quantity, t.balance_after,
            t.user_id, u.name AS user_name, t.note, t.created_at
     FROM stock_transactions t
     JOIN products p ON p.product_id = t.product_id
     JOIN users u ON u.user_id = t.user_id
     ${where}
     ORDER BY t.transaction_id DESC LIMIT ?`,
  ).all(...parameters);
  return res.json({ transactions });
});

// Sales are all-or-nothing: every line and its stock movement share one transaction.
app.post('/api/sales', (req, res, next) => {
  const { items } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Add at least one item to the sale.' });
  }
  if (items.some((item) => !item || !validId(item.product_id)
    || !validWholeNumber(item.quantity, 1))) {
    return res.status(400).json({ error: 'Each item needs a valid product_id and positive whole-number quantity.' });
  }

  const aggregatedItems = new Map();
  for (const item of items) {
    const id = Number(item.product_id);
    aggregatedItems.set(id, (aggregatedItems.get(id) || 0) + item.quantity);
  }

  try {
    const completeSale = db.transaction(() => {
      const saleLines = [];
      let total = 0;
      for (const [productId, quantity] of aggregatedItems) {
        const product = db.prepare(
          'SELECT product_id, name, unit_price, quantity FROM products WHERE product_id = ? AND active = 1',
        ).get(productId);
        if (!product) {
          throw Object.assign(new Error(`Product ${productId} was not found.`), { status: 400 });
        }
        if (quantity > product.quantity) {
          throw Object.assign(new Error(`Not enough stock for ${product.name}.`), { status: 400 });
        }
        total += product.unit_price * quantity;
        saleLines.push({ product, quantity });
      }

      const saleResult = db.prepare(
        'INSERT INTO sales (user_id, total) VALUES (?, ?)',
      ).run(req.user.user_id, total);
      const saleId = Number(saleResult.lastInsertRowid);
      const addSaleItem = db.prepare(
        'INSERT INTO sale_items (sale_id, product_id, quantity, price) VALUES (?, ?, ?, ?)',
      );

      for (const { product, quantity } of saleLines) {
        addSaleItem.run(saleId, product.product_id, quantity, product.unit_price);
        recordTransaction({
          productId: product.product_id,
          type: 'OUT',
          quantity,
          userId: req.user.user_id,
          note: `Sale #${saleId}`,
        });
      }
      return {
        sale_id: saleId,
        total,
        items: saleLines.map(({ product, quantity }) => ({
          product_id: product.product_id,
          name: product.name,
          quantity,
          price: product.unit_price,
        })),
      };
    });

    return res.status(201).json({ sale: completeSale() });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return sendDatabaseError(error, res, next);
  }
});

app.get('/api/sales', (req, res) => {
  const sales = db.prepare(
    `SELECT s.sale_id, s.user_id, u.name AS user_name, s.total, s.created_at,
            COUNT(si.sale_item_id) AS item_count
     FROM sales s
     JOIN users u ON u.user_id = s.user_id
     LEFT JOIN sale_items si ON si.sale_id = s.sale_id
     GROUP BY s.sale_id ORDER BY s.sale_id DESC LIMIT 100`,
  ).all();
  return res.json({ sales });
});

// Alerts
app.get('/api/alerts', (req, res) => {
  const status = req.query.status || 'new';
  if (!['new', 'resolved'].includes(status)) {
    return res.status(400).json({ error: 'status must be new or resolved.' });
  }
  const alerts = db.prepare(
    `SELECT a.alert_id, a.product_id, p.name AS product_name,
            p.quantity, p.reorder_level, a.message, a.status,
            a.created_at, a.resolved_at
     FROM alerts a
     JOIN products p ON p.product_id = a.product_id
     WHERE a.status = ? ORDER BY a.created_at DESC`,
  ).all(status);
  return res.json({ alerts });
});

app.patch('/api/alerts/:id/resolve', requireRoles('admin', 'storekeeper'), (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Alert ID is invalid.' });
  const result = db.prepare(
    `UPDATE alerts SET status = 'resolved', resolved_at = datetime('now')
     WHERE alert_id = ? AND status = 'new'`,
  ).run(Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: 'Open alert not found.' });
  return res.json({ message: 'Alert resolved.' });
});

// Administrators define page-based custom roles; assigned users can only use them.
app.get('/api/roles', (req, res) => {
  const roles = db.prepare(
    'SELECT custom_role_id, name, permissions, created_at, updated_at FROM custom_roles ORDER BY name',
  ).all().map((role) => ({
    ...role,
    permissions: parsePermissions(role.permissions),
  }));
  return res.json({ roles, available_pages: AVAILABLE_PAGES });
});

app.post('/api/roles', requireRoles('admin'), (req, res, next) => {
  const { name, permissions } = req.body || {};
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 60
    || !Array.isArray(permissions) || permissions.length === 0
    || permissions.some((page) => !AVAILABLE_PAGES.includes(page))) {
    return res.status(400).json({
      error: 'Provide a role name of 2 to 60 characters and at least one valid page permission.',
    });
  }
  try {
    const result = db.prepare(
      'INSERT INTO custom_roles (name, permissions) VALUES (?, ?)',
    ).run(name.trim(), JSON.stringify([...new Set(permissions)]));
    const role = db.prepare(
      'SELECT custom_role_id, name, permissions, created_at, updated_at FROM custom_roles WHERE custom_role_id = ?',
    ).get(result.lastInsertRowid);
    return res.status(201).json({
      role: { ...role, permissions: parsePermissions(role.permissions) },
    });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'A role with that name already exists.' });
    }
    return sendDatabaseError(error, res, next);
  }
});

app.put('/api/roles/:id', requireRoles('admin'), (req, res, next) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Role ID is invalid.' });
  const { name, permissions } = req.body || {};
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 60
    || !Array.isArray(permissions) || permissions.length === 0
    || permissions.some((page) => !AVAILABLE_PAGES.includes(page))) {
    return res.status(400).json({
      error: 'Provide a role name of 2 to 60 characters and at least one valid page permission.',
    });
  }
  try {
    const result = db.prepare(
      `UPDATE custom_roles SET name = ?, permissions = ?, updated_at = datetime('now')
       WHERE custom_role_id = ?`,
    ).run(name.trim(), JSON.stringify([...new Set(permissions)]), Number(req.params.id));
    if (!result.changes) return res.status(404).json({ error: 'Custom role not found.' });
    const role = db.prepare(
      'SELECT custom_role_id, name, permissions, created_at, updated_at FROM custom_roles WHERE custom_role_id = ?',
    ).get(Number(req.params.id));
    return res.json({ role: { ...role, permissions: parsePermissions(role.permissions) } });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'A role with that name already exists.' });
    }
    return sendDatabaseError(error, res, next);
  }
});

app.delete('/api/roles/:id', requireRoles('admin'), (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Role ID is invalid.' });
  const roleId = Number(req.params.id);
  const assignedUsers = db.prepare(
    'SELECT COUNT(*) AS count FROM users WHERE custom_role_id = ?',
  ).get(roleId).count;
  if (assignedUsers > 0) {
    return res.status(409).json({ error: 'Reassign or deactivate users with this role before deleting it.' });
  }
  const result = db.prepare('DELETE FROM custom_roles WHERE custom_role_id = ?').run(roleId);
  if (!result.changes) return res.status(404).json({ error: 'Custom role not found.' });
  return res.json({ message: 'Custom role deleted.' });
});

function readUserWithRole(userId) {
  const user = db.prepare(
    `SELECT u.user_id, u.name, u.email, u.staff_id, u.phone, u.role, u.custom_role_id,
            u.active, u.last_login_at, u.created_at,
            r.name AS custom_role_name, r.permissions AS custom_role_permissions
     FROM users u LEFT JOIN custom_roles r ON r.custom_role_id = u.custom_role_id
     WHERE u.user_id = ?`,
  ).get(userId);
  return publicUser(user);
}

// Administrators and custom role managers can manage team accounts.
app.get('/api/users', requireRoles('admin', 'custom'), (req, res) => {
  const where = req.user.role === 'custom' ? 'WHERE u.custom_role_id = ?' : '';
  const parameters = req.user.role === 'custom' ? [req.user.custom_role_id] : [];
  const users = db.prepare(
    `SELECT u.user_id, u.name, u.email, u.staff_id, u.phone, u.role, u.custom_role_id,
            u.active, u.last_login_at, u.created_at,
            r.name AS custom_role_name, r.permissions AS custom_role_permissions
     FROM users u LEFT JOIN custom_roles r ON r.custom_role_id = u.custom_role_id
     ${where} ORDER BY u.name`,
  ).all(...parameters).map(publicUser);
  return res.json({ users });
});

app.post('/api/users', requireRoles('admin', 'custom'), (req, res, next) => {
  const { name, email, password, role } = req.body || {};
  const body = req.body || {};
  const staffId = body.staff_id == null ? null : body.staff_id;
  const phone = body.phone == null ? null : body.phone;
  const customRoleId = role === 'custom' && validId(body.custom_role_id)
    ? Number(body.custom_role_id)
    : null;
  const customRole = customRoleId
    ? db.prepare('SELECT custom_role_id FROM custom_roles WHERE custom_role_id = ?').get(customRoleId)
    : null;
  if (typeof name !== 'string' || !name.trim()
    || typeof email !== 'string' || !email.trim()
    || typeof password !== 'string' || password.length < 8
    || (staffId !== null && (typeof staffId !== 'string' || staffId.length > 50))
    || (phone !== null && (typeof phone !== 'string' || phone.length > 30))
    || (!USER_ROLES.includes(role) && role !== 'custom')
    || (role === 'custom' && !customRole)
    || (role !== 'custom' && body.custom_role_id !== undefined)) {
    return res.status(400).json({
      error: 'Provide a name, valid email, password of at least 8 characters, supported role, and valid staff ID or phone number.',
    });
  }
  if (req.user.role === 'custom'
    && (role !== 'custom' || customRoleId !== req.user.custom_role_id)) {
    return res.status(403).json({ error: 'Custom role managers can only create users with their own role.' });
  }
  try {
    const passwordHash = bcrypt.hashSync(password, 12);
    const createUser = db.transaction(() => {
      const result = db.prepare(
        `INSERT INTO users (name, email, staff_id, phone, password_hash, role, custom_role_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        name.trim(),
        email.trim().toLowerCase(),
        typeof staffId === 'string' ? staffId.trim() || null : null,
        typeof phone === 'string' ? phone.trim() || null : null,
        passwordHash,
        role === 'custom' ? 'cashier' : role,
        customRoleId,
      );
      const user = readUserWithRole(result.lastInsertRowid);
      recordUserAudit(db, {
        target: user,
        actor: req.user,
        action: 'created',
        changedFields: ['name', 'email', 'staff_id', 'phone', 'role', ...(customRoleId ? ['custom_role_id'] : []), 'password'],
      });
      return user;
    });
    const user = createUser();
    return res.status(201).json({ user });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'That email address or staff ID is already in use.' });
    }
    return sendDatabaseError(error, res, next);
  }
});

app.get('/api/users/:id/audit', requireRoles('admin'), (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'User ID is invalid.' });
  const userId = Number(req.params.id);
  const target = db.prepare('SELECT user_id FROM users WHERE user_id = ?').get(userId);
  if (!target) return res.status(404).json({ error: 'User not found.' });

  const events = db.prepare(
    `SELECT audit_id, target_name, actor_user_id, actor_name, action, changed_fields, created_at
     FROM user_audit_log WHERE target_user_id = ?
     ORDER BY audit_id DESC LIMIT 100`,
  ).all(userId).map((event) => ({
    ...event,
    changed_fields: JSON.parse(event.changed_fields),
  }));
  return res.json({ events });
});

app.put('/api/users/:id', requireRoles('admin', 'custom'), (req, res, next) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'User ID is invalid.' });
  const userId = Number(req.params.id);
  const body = req.body || {};
  const existing = db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId);
  if (!existing) return res.status(404).json({ error: 'User not found.' });

  const name = body.name === undefined ? existing.name : body.name;
  const email = body.email === undefined ? existing.email : body.email;
  const existingRole = existing.custom_role_id ? 'custom' : existing.role;
  const role = body.role === undefined ? existingRole : body.role;
  const customRoleIdValue = body.custom_role_id === undefined
    ? existing.custom_role_id
    : body.custom_role_id;
  const customRoleId = role === 'custom' && validId(customRoleIdValue)
    ? Number(customRoleIdValue)
    : null;
  const customRoleExists = customRoleId
    ? db.prepare('SELECT custom_role_id FROM custom_roles WHERE custom_role_id = ?').get(customRoleId)
    : null;
  const databaseRole = role === 'custom' ? 'cashier' : role;
  const active = body.active === undefined ? existing.active : body.active;
  const staffIdValue = body.staff_id === undefined ? existing.staff_id : body.staff_id;
  const phoneValue = body.phone === undefined ? existing.phone : body.phone;
  const staffId = staffIdValue == null
    ? null
    : typeof staffIdValue === 'string' ? staffIdValue.trim() || null : undefined;
  const phone = phoneValue == null
    ? null
    : typeof phoneValue === 'string' ? phoneValue.trim() || null : undefined;
  if (typeof name !== 'string' || !name.trim()
    || typeof email !== 'string' || !email.trim()
    || (!USER_ROLES.includes(role) && role !== 'custom')
    || (role === 'custom' && !customRoleExists)
    || (role !== 'custom' && body.custom_role_id !== undefined && body.custom_role_id !== null)
    || ![0, 1, true, false].includes(active)
    || staffId === undefined || (staffId && staffId.length > 50)
    || phone === undefined || (phone && phone.length > 30)) {
    return res.status(400).json({ error: 'Name, email, role, active status, staff ID, or phone number is invalid.' });
  }
  const normalizedName = name.trim();
  const normalizedEmail = email.trim().toLowerCase();
  const normalizedActive = active ? 1 : 0;
  if (req.user.role === 'custom'
    && (existing.role === 'admin'
      || existing.custom_role_id !== req.user.custom_role_id
      || role !== existingRole
      || customRoleId !== existing.custom_role_id)) {
    return res.status(403).json({ error: 'Custom role managers can only update accounts assigned to their own role.' });
  }
  if (userId === req.user.user_id && (role !== existingRole || customRoleId !== existing.custom_role_id || normalizedActive === 0)) {
    return res.status(400).json({ error: 'You cannot deactivate or change your own role.' });
  }
  if (!existing.custom_role_id && existing.role === 'admin' && existing.active === 1
    && (databaseRole !== 'admin' || customRoleId !== null || normalizedActive === 0)) {
    const otherAdmins = db.prepare(
      "SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND active = 1 AND user_id != ?",
    ).get(userId).count;
    if (otherAdmins === 0) {
      return res.status(400).json({ error: 'The last active administrator cannot be demoted or deactivated.' });
    }
  }
  if (body.password !== undefined
    && (typeof body.password !== 'string' || body.password.length < 8)) {
    return res.status(400).json({ error: 'A new password must be at least 8 characters.' });
  }

  const changedFields = [];
  if (normalizedName !== existing.name) changedFields.push('name');
  if (normalizedEmail !== existing.email) changedFields.push('email');
  if (staffId !== (existing.staff_id || null)) changedFields.push('staff_id');
  if (phone !== (existing.phone || null)) changedFields.push('phone');
  if (role !== existingRole || customRoleId !== existing.custom_role_id) {
    changedFields.push('role');
    if (customRoleId !== existing.custom_role_id) changedFields.push('custom_role_id');
  }
  if (normalizedActive !== existing.active) changedFields.push('active');
  if (body.password !== undefined) changedFields.push('password');

  try {
    const passwordHash = body.password === undefined
      ? existing.password_hash
      : bcrypt.hashSync(body.password, 12);
    const updateUser = db.transaction(() => {
      db.prepare(
        `UPDATE users SET name = ?, email = ?, staff_id = ?, phone = ?, role = ?,
                          custom_role_id = ?, active = ?, password_hash = ?
         WHERE user_id = ?`,
      ).run(
        normalizedName,
        normalizedEmail,
        staffId,
        phone,
        databaseRole,
        customRoleId,
        normalizedActive,
        passwordHash,
        userId,
      );
      const user = readUserWithRole(userId);
      if (changedFields.length) {
        const action = existing.active === 1 && normalizedActive === 0
          ? 'deactivated'
          : existing.active === 0 && normalizedActive === 1
            ? 'reactivated'
            : changedFields.length === 1 && changedFields[0] === 'password'
              ? 'password_changed'
              : 'updated';
        recordUserAudit(db, { target: user, actor: req.user, action, changedFields });
      }
      return user;
    });
    const user = updateUser();
    return res.json({ user });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'That email address or staff ID is already in use.' });
    }
    return sendDatabaseError(error, res, next);
  }
});

app.delete('/api/users/:id', requireRoles('admin', 'custom'), (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'User ID is invalid.' });
  const userId = Number(req.params.id);
  if (userId === req.user.user_id) {
    return res.status(400).json({ error: 'You cannot deactivate your own account.' });
  }
  const target = db.prepare(
    'SELECT user_id, name, role, custom_role_id, active FROM users WHERE user_id = ?',
  ).get(userId);
  if (!target || target.active === 0) return res.status(404).json({ error: 'Active user not found.' });
  if (req.user.role === 'custom'
    && (target.role === 'admin' || target.custom_role_id !== req.user.custom_role_id)) {
    return res.status(403).json({ error: 'Custom role managers can only deactivate accounts assigned to their own role.' });
  }
  if (target.role === 'admin') {
    const activeAdmins = db.prepare(
      "SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND active = 1",
    ).get().count;
    if (activeAdmins <= 1) {
      return res.status(400).json({ error: 'The last active administrator cannot be deactivated.' });
    }
  }
  const deactivateUser = db.transaction(() => {
    db.prepare('UPDATE users SET active = 0 WHERE user_id = ?').run(userId);
    recordUserAudit(db, {
      target,
      actor: req.user,
      action: 'deactivated',
      changedFields: ['active'],
    });
  });
  deactivateUser();
  return res.json({ message: 'User deactivated.' });
});

// Basic stock, low-stock, transaction, and sales reports.
app.get('/api/reports/:type', requireRoles('admin', 'storekeeper'), (req, res) => {
  const { type } = req.params;
  if (!['stock', 'low-stock', 'transactions', 'sales'].includes(type)) {
    return res.status(400).json({ error: 'Report type must be stock, low-stock, transactions, or sales.' });
  }

  let rows;
  let headers;
  if (type === 'stock') {
    rows = db.prepare(
      `SELECT p.product_id, p.name, p.sku, p.barcode_value, c.name AS category,
              s.name AS supplier, p.quantity, p.reorder_level, p.unit_price,
              (p.quantity * p.unit_price) AS stock_value
       FROM products p
       LEFT JOIN categories c ON c.category_id = p.category_id
       LEFT JOIN suppliers s ON s.supplier_id = p.supplier_id
       WHERE p.active = 1 ORDER BY p.name`,
    ).all();
    headers = ['product_id', 'name', 'sku', 'barcode_value', 'category', 'supplier', 'quantity', 'reorder_level', 'unit_price', 'stock_value'];
  } else if (type === 'low-stock') {
    rows = db.prepare(
      `SELECT product_id, name, sku, barcode_value, quantity, reorder_level
       FROM products WHERE active = 1 AND quantity <= reorder_level
       ORDER BY quantity, name`,
    ).all();
    headers = ['product_id', 'name', 'sku', 'barcode_value', 'quantity', 'reorder_level'];
  } else if (type === 'transactions') {
    const parameters = [];
    const dateFilter = reportDateFilters(req.query, 't.created_at', parameters);
    if (dateFilter.error) return res.status(400).json({ error: dateFilter.error });
    rows = db.prepare(
      `SELECT t.transaction_id, t.created_at, p.name AS product_name,
              p.barcode_value, t.type, t.quantity, t.balance_after,
              u.name AS user_name, t.note
       FROM stock_transactions t
       JOIN products p ON p.product_id = t.product_id
       JOIN users u ON u.user_id = t.user_id
       WHERE 1 = 1 ${dateFilter.where}
       ORDER BY t.transaction_id DESC`,
    ).all(...parameters);
    headers = ['transaction_id', 'created_at', 'product_name', 'barcode_value', 'type', 'quantity', 'balance_after', 'user_name', 'note'];
  } else {
    const parameters = [];
    const dateFilter = reportDateFilters(req.query, 's.created_at', parameters);
    if (dateFilter.error) return res.status(400).json({ error: dateFilter.error });
    rows = db.prepare(
      `SELECT s.sale_id, s.created_at, u.name AS user_name, s.total,
              COUNT(si.sale_item_id) AS item_count
       FROM sales s
       JOIN users u ON u.user_id = s.user_id
       LEFT JOIN sale_items si ON si.sale_id = s.sale_id
       WHERE 1 = 1 ${dateFilter.where}
       GROUP BY s.sale_id ORDER BY s.sale_id DESC`,
    ).all(...parameters);
    headers = ['sale_id', 'created_at', 'user_name', 'total', 'item_count'];
  }

  if (req.query.format === 'csv') {
    const csv = [
      headers.map(csvCell).join(','),
      ...rows.map((row) => headers.map((header) => csvCell(row[header])).join(',')),
    ].join('\r\n');
    res.type('text/csv');
    res.set('Content-Disposition', `attachment; filename="${type}-report.csv"`);
    return res.send(csv);
  }

  const totals = type === 'stock'
    ? { stock_value: rows.reduce((sum, row) => sum + row.stock_value, 0) }
    : type === 'sales'
      ? { sales_total: rows.reduce((sum, row) => sum + row.total, 0) }
      : {};
  return res.json({ report: type, totals, rows });
});

// Serve the plain HTML app when the web folder has been created.
app.use('/product-images', express.static(productImageDirectory, {
  dotfiles: 'deny',
  index: false,
}));
if (fs.existsSync(webDirectory)) {
  app.use(express.static(webDirectory));
}

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API endpoint not found.' });
  }
  return res.status(404).send('Page not found.');
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body must contain valid JSON.' });
  }
  if (error instanceof multer.MulterError) {
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    const message = error.code === 'LIMIT_FILE_SIZE'
      ? 'Product images must be 5 MB or smaller.'
      : 'Only one product image can be uploaded at a time.';
    return res.status(status).json({ error: message });
  }
  if (error.status) {
    return res.status(error.status).json({ error: error.message });
  }
  console.error('Request error:', error.message);
  return res.status(500).json({ error: 'An unexpected server error occurred.' });
});

if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SIMS server running at http://localhost:${PORT}`);
  });
}

module.exports = { app, recordTransaction };
