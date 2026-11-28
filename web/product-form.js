(() => {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = 'product-form.css';
  document.head.append(stylesheet);

  let dialog;
  let formOptions;
  let formCallbacks = {};
  let editingProduct = null;
  let barcodeLibraryPromise;
  let qrLibraryPromise;

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    })[character]);
  }

  function ensureDialog() {
    if (dialog?.isConnected) return dialog;

    dialog = document.createElement('dialog');
    dialog.id = 'product-form-dialog';
    dialog.className = 'product-form-dialog';
    dialog.setAttribute('aria-labelledby', 'product-form-title');
    document.body.append(dialog);
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeDialog();
    });
    dialog.addEventListener('close', () => {
      editingProduct = null;
      formCallbacks = {};
    });
    return dialog;
  }

  function closeDialog() {
    if (dialog?.open) dialog.close();
  }

  function loadLibrary(src, globalName, existingPromise) {
    if (window[globalName]) return Promise.resolve(window[globalName]);
    if (existingPromise) return existingPromise;

    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = () => {
        if (window[globalName]) resolve(window[globalName]);
        else reject(new Error('The label library loaded but could not be started.'));
      };
      script.onerror = () => reject(new Error('Could not load barcode and QR libraries. Check your internet connection.'));
      document.head.append(script);
    });
  }

  function loadBarcodeLibrary() {
    barcodeLibraryPromise = loadLibrary(
      'https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js',
      'JsBarcode',
      barcodeLibraryPromise,
    ).catch((error) => {
      barcodeLibraryPromise = null;
      throw error;
    });
    return barcodeLibraryPromise;
  }

  function loadQrLibrary() {
    qrLibraryPromise = loadLibrary(
      'https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js',
      'QRCode',
      qrLibraryPromise,
    ).catch((error) => {
      qrLibraryPromise = null;
      throw error;
    });
    return qrLibraryPromise;
  }

  function formMarkup(categories, suppliers, product, barcode) {
    const isEditing = Boolean(product);
    const escValue = esc;
    const categoryOptions = categories.map((category) => `
      <option value="${escValue(category.category_id)}"
        ${String(product?.category_id ?? '') === String(category.category_id) ? 'selected' : ''}>
        ${escValue(category.name)}
      </option>
    `).join('');
    const supplierOptions = suppliers.map((supplier) => `
      <option value="${escValue(supplier.supplier_id)}"
        ${String(product?.supplier_id ?? '') === String(supplier.supplier_id) ? 'selected' : ''}>
        ${escValue(supplier.name)}
      </option>
    `).join('');

    return `
      <form id="product-form" class="product-form-content" novalidate>
        <div class="product-form-heading">
          <div>
            <p class="product-form-kicker">${isEditing ? 'PRODUCT DETAILS' : 'PRODUCT SETUP'}</p>
            <h2 id="product-form-title">${isEditing ? 'Edit product' : 'Add a product'}</h2>
            <p class="product-form-intro">${isEditing
              ? 'Update the product information. Stock quantity can only be changed with a stock transaction.'
              : 'Add the details your team needs to identify and track this product.'}</p>
          </div>
          <button class="product-form-close" type="button" data-product-form-close aria-label="Close">×</button>
        </div>

        <div id="product-form-error" class="product-form-error" role="alert" hidden></div>
        <div class="product-form-grid">
          <div class="product-form-field field-wide">
            <label for="product-name">Product name <span aria-hidden="true">*</span></label>
            <input id="product-name" name="name" class="form-control" maxlength="160"
              value="${escValue(product?.name || '')}" autocomplete="off" required>
            <small class="field-error" data-error-for="name"></small>
          </div>

          <div class="product-form-field">
            <label for="product-sku">SKU</label>
            <input id="product-sku" name="sku" class="form-control" maxlength="80"
              value="${escValue(product?.sku || '')}" placeholder="Optional store code" autocomplete="off">
            <small class="field-error" data-error-for="sku"></small>
          </div>
          <div class="product-form-field">
            <label for="product-barcode">Barcode / QR value</label>
            <input id="product-barcode" name="barcode_value" class="form-control" maxlength="120"
              value="${escValue(product?.barcode_value || barcode || '')}" placeholder="Leave blank to auto-generate" autocomplete="off">
            <small class="field-help">Blank values get an automatic INV code.</small>
            <small class="field-error" data-error-for="barcode_value"></small>
          </div>

          <div class="product-form-field">
            <label for="product-category">Category</label>
            <select id="product-category" name="category_id" class="form-select">
              <option value="">Select a category</option>
              ${categoryOptions}
            </select>
            <small class="field-error" data-error-for="category_id"></small>
          </div>
          <div class="product-form-field">
            <label for="product-supplier">Supplier</label>
            <select id="product-supplier" name="supplier_id" class="form-select">
              <option value="">No supplier selected</option>
              ${supplierOptions}
            </select>
            <small class="field-error" data-error-for="supplier_id"></small>
          </div>

          <div class="product-form-field">
            <label for="product-price">Unit price (₦) <span aria-hidden="true">*</span></label>
            <input id="product-price" name="unit_price" class="form-control" type="number"
              min="0" max="9999999999.99" step="0.01" value="${escValue(product?.unit_price ?? '')}"
              inputmode="decimal" required>
            <small class="field-error" data-error-for="unit_price"></small>
          </div>
          ${isEditing ? '' : `
            <div class="product-form-field">
              <label for="product-opening-quantity">Opening quantity</label>
              <input id="product-opening-quantity" name="quantity" class="form-control" type="number"
                min="0" step="1" value="0" inputmode="numeric">
              <small class="field-help">Recorded as an “Opening stock” transaction.</small>
              <small class="field-error" data-error-for="quantity"></small>
            </div>
          `}
          <div class="product-form-field">
            <label for="product-reorder-level">Reorder level</label>
            <input id="product-reorder-level" name="reorder_level" class="form-control" type="number"
              min="0" step="1" value="${escValue(product?.reorder_level ?? 5)}" inputmode="numeric">
            <small class="field-help">You’ll be alerted at this quantity or below.</small>
            <small class="field-error" data-error-for="reorder_level"></small>
          </div>
        </div>

        <div class="product-form-footer">
          <span class="required-note"><span aria-hidden="true">*</span> Required fields</span>
          <div class="product-form-actions">
            <button class="button button-outline" type="button" data-product-form-close>Cancel</button>
            <button id="save-product-button" class="button button-amber" type="submit">
              ${isEditing ? 'Save changes' : 'Save product'}
            </button>
          </div>
        </div>
      </form>
    `;
  }

  function validateForm(form) {
    const values = new FormData(form);
    const errors = {};
    const name = String(values.get('name') || '').trim();
    const unitPrice = String(values.get('unit_price') || '').trim();
    const openingQuantity = String(values.get('quantity') || '0').trim();
    const reorderLevel = String(values.get('reorder_level') || '5').trim();

    if (!name) errors.name = 'Enter a product name.';
    if (!unitPrice || !Number.isFinite(Number(unitPrice)) || Number(unitPrice) < 0) {
      errors.unit_price = 'Enter a unit price of zero or more.';
    }
    if (!/^\d+$/.test(openingQuantity) || !Number.isSafeInteger(Number(openingQuantity))) {
      errors.quantity = 'Opening quantity must be a safe whole number of zero or more.';
    }
    if (!/^\d+$/.test(reorderLevel) || !Number.isSafeInteger(Number(reorderLevel))) {
      errors.reorder_level = 'Reorder level must be a safe whole number of zero or more.';
    }

    return { errors, values, name, unitPrice, openingQuantity, reorderLevel };
  }

  function showFieldErrors(form, errors) {
    form.querySelectorAll('.field-error').forEach((element) => {
      element.textContent = '';
    });
    form.querySelectorAll('.form-control, .form-select').forEach((element) => {
      element.removeAttribute('aria-invalid');
    });
    for (const [field, message] of Object.entries(errors)) {
      const input = form.elements.namedItem(field);
      const error = form.querySelector(`[data-error-for="${field}"]`);
      if (input) input.setAttribute('aria-invalid', 'true');
      if (error) error.textContent = message;
    }
    const firstInvalid = form.querySelector('[aria-invalid="true"]');
    firstInvalid?.focus();
  }

  async function loadLookups(options) {
    const [categoryResult, supplierResult] = await Promise.all([
      options.api('/api/categories'),
      options.user?.role === 'admin' || options.user?.role === 'storekeeper'
        ? options.api('/api/suppliers')
        : Promise.resolve({ suppliers: [] }),
    ]);

    return {
      categories: Array.isArray(categoryResult.categories) ? categoryResult.categories : [],
      suppliers: Array.isArray(supplierResult.suppliers) ? supplierResult.suppliers : [],
    };
  }

  function showError(message) {
    const error = dialog.querySelector('#product-form-error');
    error.textContent = message;
    error.hidden = false;
  }

  function showLabel(product, options) {
    const code = product.barcode_value;
    if (!code) {
      showError('The product was saved, but the server did not return a barcode value.');
      return;
    }

    dialog.innerHTML = `
      <section class="product-label-result" aria-labelledby="product-label-title">
        <div class="product-form-heading no-print">
          <div>
            <p class="product-form-kicker">PRODUCT SAVED</p>
            <h2 id="product-label-title">${esc(product.name)}</h2>
            <p class="product-form-intro">Your product code is ready to print or scan.</p>
          </div>
          <button class="product-form-close" type="button" data-product-form-close aria-label="Close">×</button>
        </div>
        <p id="label-library-error" class="product-form-error" role="alert" hidden></p>
        <article class="printable-product-label">
          <strong class="print-label-name">${esc(product.name)}</strong>
          <span class="print-label-price">${moneyText(product.unit_price)}</span>
          <svg id="product-barcode" aria-label="Barcode for ${esc(code)}"></svg>
          <div id="product-qr" class="product-qr" aria-label="QR code for ${esc(code)}"></div>
          <span class="print-label-code">${esc(code)}</span>
        </article>
        <div class="product-form-footer no-print">
          <span class="label-caption">Code128 barcode and QR use the same product code.</span>
          <div class="product-form-actions">
            <button id="add-another-product" class="button button-outline" type="button">Add another</button>
            <button id="print-product-label" class="button button-primary" type="button">Print label</button>
          </div>
        </div>
      </section>
    `;

    const error = dialog.querySelector('#label-library-error');
    Promise.all([loadBarcodeLibrary(), loadQrLibrary()])
      .then(([JsBarcode, QRCode]) => {
        JsBarcode(dialog.querySelector('#product-barcode'), code, {
          format: 'CODE128',
          displayValue: false,
          height: 54,
          margin: 0,
          width: 1.7,
          lineColor: '#17233b',
        });
        const qrElement = dialog.querySelector('#product-qr');
        qrElement.replaceChildren();
        new QRCode(qrElement, {
          text: code,
          width: 112,
          height: 112,
          colorDark: '#17233b',
          colorLight: '#ffffff',
          correctLevel: QRCode.CorrectLevel.M,
        });
      })
      .catch((libraryError) => {
        error.textContent = libraryError.message;
        error.hidden = false;
      });

    dialog.querySelector('#print-product-label').addEventListener('click', () => window.print());
    dialog.querySelector('#add-another-product').addEventListener('click', () => {
      openCreate(options, formCallbacks);
    });
    dialog.querySelectorAll('[data-product-form-close]').forEach((button) => {
      button.addEventListener('click', closeDialog);
    });
  }

  function moneyText(value) {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency: 'NGN',
      maximumFractionDigits: 2,
    }).format(Number(value) || 0);
  }

  async function submitProduct(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const error = dialog.querySelector('#product-form-error');
    const button = form.querySelector('#save-product-button');
    error.hidden = true;

    const validation = validateForm(form);
    showFieldErrors(form, validation.errors);
    if (Object.keys(validation.errors).length) return;

    const productData = {
      name: validation.name,
      sku: String(validation.values.get('sku') || '').trim() || null,
      barcode_value: String(validation.values.get('barcode_value') || '').trim() || null,
      category_id: validation.values.get('category_id')
        ? Number(validation.values.get('category_id'))
        : null,
      supplier_id: validation.values.get('supplier_id')
        ? Number(validation.values.get('supplier_id'))
        : null,
      unit_price: Number(validation.unitPrice),
      reorder_level: Number(validation.reorderLevel),
    };

    if (!editingProduct) productData.quantity = Number(validation.openingQuantity);
    const isEditing = Boolean(editingProduct);
    const endpoint = isEditing
      ? `/api/products/${encodeURIComponent(editingProduct.product_id)}`
      : '/api/products';

    button.disabled = true;
    button.textContent = isEditing ? 'Saving…' : 'Saving product…';
    try {
      const result = await formOptions.api(endpoint, {
        method: isEditing ? 'PUT' : 'POST',
        body: JSON.stringify(productData),
      });

      if (isEditing) {
        const savedProduct = result.product;
        closeDialog();
        formCallbacks.onSaved?.();
        formOptions.toast(`${savedProduct.name} updated.`);
        return;
      }

      formCallbacks.onSaved?.();
      formOptions.toast('Product saved. Its stock history is ready.');
      showLabel(result.product, formOptions);
    } catch (requestError) {
      const message = requestError.message.toLowerCase().includes('already exists')
        ? 'That SKU or barcode is already in use. Enter a different code and try again.'
        : requestError.message;
      showError(message);
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = isEditing ? 'Save changes' : 'Save product';
      }
    }
  }

  async function openForm(product, options, callbacks = {}, prefilledBarcode = '') {
    formOptions = options;
    formCallbacks = callbacks;
    editingProduct = product;
    const activeDialog = ensureDialog();
    activeDialog.innerHTML = '<div class="product-form-loading" role="status">Loading product options…</div>';
    if (!activeDialog.open) activeDialog.showModal();

    try {
      const lookups = await loadLookups(options);
      if (!activeDialog.open) return;
      activeDialog.innerHTML = formMarkup(
        lookups.categories,
        lookups.suppliers,
        product,
        prefilledBarcode,
      );
      activeDialog.querySelector('#product-form').addEventListener('submit', submitProduct);
      activeDialog.querySelectorAll('[data-product-form-close]').forEach((button) => {
        button.addEventListener('click', closeDialog);
      });
      activeDialog.querySelector('#product-name').focus();
    } catch (error) {
      activeDialog.innerHTML = `
        <section class="product-form-content">
          <div class="product-form-heading">
            <div><h2 id="product-form-title">Product form unavailable</h2></div>
            <button class="product-form-close" type="button" data-product-form-close aria-label="Close">×</button>
          </div>
          <p class="product-form-error" role="alert">${esc(error.message)}</p>
          <div class="product-form-footer">
            <span></span>
            <button class="button button-outline" type="button" data-product-form-close>Close</button>
          </div>
        </section>
      `;
      activeDialog.querySelectorAll('[data-product-form-close]').forEach((button) => {
        button.addEventListener('click', closeDialog);
      });
    }
  }

  async function openCreate(options, callbacks = {}) {
    return openForm(null, options, callbacks, callbacks.barcode || '');
  }

  async function openEdit(productId, options, callbacks = {}) {
    formOptions = options;
    formCallbacks = callbacks;
    const activeDialog = ensureDialog();
    activeDialog.innerHTML = '<div class="product-form-loading" role="status">Loading product…</div>';
    if (!activeDialog.open) activeDialog.showModal();

    try {
      const result = await options.api(`/api/products/${encodeURIComponent(productId)}`);
      if (!activeDialog.open) return;
      await openForm(result.product, options, callbacks);
    } catch (error) {
      activeDialog.innerHTML = `
        <section class="product-form-content">
          <div class="product-form-heading">
            <div><h2 id="product-form-title">Could not load product</h2></div>
            <button class="product-form-close" type="button" data-product-form-close aria-label="Close">×</button>
          </div>
          <p class="product-form-error" role="alert">${esc(error.message)}</p>
          <div class="product-form-footer">
            <span></span>
            <button class="button button-outline" type="button" data-product-form-close>Close</button>
          </div>
        </section>
      `;
      activeDialog.querySelectorAll('[data-product-form-close]').forEach((button) => {
        button.addEventListener('click', closeDialog);
      });
    }
  }

  window.SimsProductForm = { openCreate, openEdit };
})();
