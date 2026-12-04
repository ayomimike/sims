(() => {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = 'products.css';
  document.head.append(stylesheet);

  let renderId = 0;
  let searchTimer = null;
  const state = {
    search: '',
    categoryId: '',
    status: '',
    products: [],
    categories: [],
  };

  const money = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 2,
  });
  const number = new Intl.NumberFormat('en-NG');
  const dateFormatter = new Intl.DateTimeFormat('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

  function formatProductDate(value) {
    return value ? dateFormatter.format(new Date(`${value}T00:00:00.000Z`)) : '—';
  }

  function productStatus(product) {
    if (Number(product.quantity) === 0) return { text: 'Out of stock', className: 'out' };
    if (Number(product.quantity) <= Number(product.reorder_level)) {
      return { text: 'Low stock', className: 'low' };
    }
    return { text: 'In stock', className: 'in' };
  }

  function getFiltersFromHash() {
    const query = new URLSearchParams(window.location.hash.split('?')[1] || '');
    state.search = query.get('search') || '';
  }

  function createDialogs(options) {
    return `
      <dialog id="new-category-dialog" class="category-dialog" aria-labelledby="category-dialog-title">
        <form id="new-category-form" class="dialog-content">
          <div class="dialog-heading">
            <div>
              <h2 id="category-dialog-title">New category</h2>
              <p>Group similar products to make them easier to find.</p>
            </div>
            <button class="dialog-close" type="button" data-close-dialog="new-category-dialog" aria-label="Close">×</button>
          </div>
          <label class="form-label" for="new-category-name">Category name</label>
          <input class="form-control" id="new-category-name" name="name" maxlength="80"
            placeholder="For example, Beverages" required>
          <p id="category-dialog-error" class="dialog-error" role="alert" hidden></p>
          <div class="dialog-actions">
            <button class="button button-outline" type="button" data-close-dialog="new-category-dialog">Cancel</button>
            <button class="button button-primary" type="submit">Save category</button>
          </div>
        </form>
      </dialog>

      <dialog id="product-detail-dialog" class="product-dialog" aria-labelledby="product-dialog-title">
        <div id="product-detail-content" class="dialog-content"></div>
      </dialog>

      <dialog id="delete-product-dialog" class="confirm-dialog" aria-labelledby="delete-dialog-title">
        <div class="dialog-content">
          <div class="dialog-heading">
            <div>
              <h2 id="delete-dialog-title">Archive product?</h2>
              <p id="delete-dialog-copy">The product will be hidden from the active list. Its stock history will be kept.</p>
            </div>
            <button class="dialog-close" type="button" data-close-dialog="delete-product-dialog" aria-label="Close">×</button>
          </div>
          <div class="dialog-actions">
            <button class="button button-outline" type="button" data-close-dialog="delete-product-dialog">Cancel</button>
            <button id="confirm-delete-product" class="button button-danger" type="button">Archive product</button>
          </div>
        </div>
      </dialog>
    `;
  }

  function renderRows(products, options) {
    const role = options.user?.role;
    const hasPermission = window.SimsPermissions.hasPermission;
    const canManage = role === 'admin' || role === 'storekeeper'
      || (role === 'custom' && hasPermission(options.user, 'products'));
    const canDelete = role === 'admin' || (role === 'custom' && hasPermission(options.user, 'products'));
    const canPrint = hasPermission(options.user, 'labels');

    if (!products.length) {
      return `
        <tr><td colspan="7">
          <div class="products-empty">
            <span class="products-empty-icon" aria-hidden="true">▤</span>
            <strong>${state.search || state.categoryId || state.status ? 'No matching products' : 'No products yet'}</strong>
            <p>${state.search || state.categoryId || state.status
              ? 'Try changing your search or filters.'
              : 'Add your first product to start keeping track of store stock.'}</p>
          </div>
        </td></tr>
      `;
    }

    return products.map((product) => {
      const status = productStatus(product);
      return `
        <tr>
          <td class="product-name-cell">
            <strong>${options.esc(product.name)}</strong>
            <small>${options.esc(product.category_name || 'Uncategorised')}</small>
          </td>
          <td class="product-code">${options.esc(product.sku || '—')}</td>
          <td>${options.esc(product.category_name || '—')}</td>
          <td class="quantity-cell">${number.format(product.quantity)}</td>
          <td>${money.format(Number(product.unit_price) || 0)}</td>
          <td><span class="product-status ${status.className}">${status.text}</span></td>
          <td>
            <div class="product-actions">
              <button class="product-action" type="button" data-action="view" data-id="${options.esc(product.product_id)}">View</button>
              ${canManage ? `<button class="product-action" type="button" data-action="edit" data-id="${options.esc(product.product_id)}">Edit</button>` : ''}
              ${canDelete ? `<button class="product-action danger" type="button" data-action="delete" data-id="${options.esc(product.product_id)}" data-name="${options.esc(product.name)}">Delete</button>` : ''}
              ${canPrint ? `<a class="product-action" href="#/labels?product_id=${encodeURIComponent(product.product_id)}" aria-label="Print label for ${options.esc(product.name)}">Print label</a>` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  async function loadProducts(container, options, currentRender = renderId) {
    const body = container.querySelector('#products-table-body');
    const count = container.querySelector('#products-result-count');
    if (!body || !count) return;

    body.innerHTML = '<tr><td colspan="7"><div class="products-empty">Loading products…</div></td></tr>';
    count.textContent = 'Loading…';

    try {
      const params = new URLSearchParams();
      if (state.search) params.set('search', state.search);
      if (state.categoryId) params.set('category_id', state.categoryId);
      if (state.status) params.set('status', state.status);
      const query = params.toString();
      const result = await options.api(`/api/products${query ? `?${query}` : ''}`);
      if (currentRender !== renderId || !container.isConnected) return;
      state.products = Array.isArray(result.products) ? result.products : [];
      body.innerHTML = renderRows(state.products, options);
      count.textContent = `${number.format(state.products.length)} ${state.products.length === 1 ? 'result' : 'results'}`;
    } catch (error) {
      if (currentRender !== renderId || !container.isConnected) return;
      body.innerHTML = `<tr><td colspan="7"><div class="products-error" role="alert">${options.esc(error.message)} <button id="retry-products" class="button button-outline button-small" type="button">Try again</button></div></td></tr>`;
      count.textContent = 'Could not load';
      container.querySelector('#retry-products').addEventListener('click', () => {
        loadProducts(container, options, currentRender);
      });
    }
  }

  async function loadCategories(options) {
    const result = await options.api('/api/categories');
    state.categories = Array.isArray(result.categories) ? result.categories : [];
  }

  function openCategoryDialog(container) {
    const dialog = container.querySelector('#new-category-dialog');
    container.querySelector('#category-dialog-error').hidden = true;
    container.querySelector('#new-category-name').value = '';
    dialog.showModal();
    container.querySelector('#new-category-name').focus();
  }

  async function saveCategory(container, options, event) {
    event.preventDefault();
    const input = container.querySelector('#new-category-name');
    const errorElement = container.querySelector('#category-dialog-error');
    const button = event.currentTarget.querySelector('[type="submit"]');
    if (options.user?.role !== 'admin') {
      errorElement.textContent = 'Only an administrator can add categories.';
      errorElement.hidden = false;
      return;
    }
    const name = input.value.trim();
    if (!name) {
      errorElement.textContent = 'Enter a category name.';
      errorElement.hidden = false;
      input.focus();
      return;
    }

    button.disabled = true;
    try {
      await options.api('/api/categories', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      container.querySelector('#new-category-dialog').close();
      options.toast('Category saved.');
      await loadCategories(options);
      render(container, options);
    } catch (error) {
      errorElement.textContent = error.message;
      errorElement.hidden = false;
    } finally {
      button.disabled = false;
    }
  }

  async function showProductDetails(container, options, productId) {
    const dialog = container.querySelector('#product-detail-dialog');
    const content = container.querySelector('#product-detail-content');
    content.innerHTML = '<div class="dialog-loading" role="status">Loading product details…</div>';
    dialog.showModal();

    try {
      const result = await options.api(`/api/products/${encodeURIComponent(productId)}`);
      const product = result.product;
      const transactions = Array.isArray(result.transactions) ? result.transactions : [];
      const status = productStatus(product);
      content.innerHTML = `
        <div class="dialog-heading">
          <div>
            <h2 id="product-dialog-title">${options.esc(product.name)}</h2>
            <p>${options.esc(product.category_name || 'Uncategorised')} · ${options.esc(product.sku || product.barcode_value)}</p>
          </div>
          <button class="dialog-close" type="button" data-close-dialog="product-detail-dialog" aria-label="Close">×</button>
        </div>
        ${product.image_path
          ? `<img class="product-detail-image" src="/product-images/${options.esc(encodeURIComponent(product.image_path))}" alt="${options.esc(product.name)}">`
          : ''}
        ${product.description
          ? `<p class="product-detail-description">${options.esc(product.description)}</p>`
          : ''}
        <span class="product-status ${status.className}">${status.text}</span>
        <div class="product-detail-grid" style="margin-top:15px">
          <div class="product-detail"><span>Barcode / QR code</span><strong>${options.esc(product.barcode_value || '—')}</strong></div>
          <div class="product-detail"><span>SKU</span><strong>${options.esc(product.sku || '—')}</strong></div>
          <div class="product-detail"><span>Brand / manufacturer</span><strong>${options.esc(product.brand || '—')}</strong></div>
          <div class="product-detail"><span>Quantity</span><strong>${number.format(product.quantity)}</strong></div>
          <div class="product-detail"><span>Reorder level</span><strong>${number.format(product.reorder_level)}</strong></div>
          <div class="product-detail"><span>Unit price</span><strong>${money.format(Number(product.unit_price) || 0)}</strong></div>
          <div class="product-detail"><span>Supplier</span><strong>${options.esc(product.supplier_name || '—')}</strong></div>
          <div class="product-detail"><span>Production date</span><strong>${formatProductDate(product.production_date)}</strong></div>
          <div class="product-detail"><span>Expiry date</span><strong>${formatProductDate(product.expiry_date)}</strong></div>
        </div>
        <section class="detail-transactions">
          <h3>Recent stock transactions</h3>
          ${transactions.length
            ? `<ul class="detail-transactions-list">${transactions.map((transaction) => `<li><span><strong>${options.esc(transaction.type)}</strong> · ${number.format(transaction.quantity)} units</span><span>Balance ${number.format(transaction.balance_after)}<br>${options.esc(transaction.note || '')}</span></li>`).join('')}</ul>`
            : '<p class="muted-copy">No stock transactions have been recorded for this product.</p>'}
        </section>
      `;
    } catch (error) {
      content.innerHTML = `
        <div class="dialog-heading">
          <div><h2 id="product-dialog-title">Product details</h2></div>
          <button class="dialog-close" type="button" data-close-dialog="product-detail-dialog" aria-label="Close">×</button>
        </div>
        <p class="dialog-error" role="alert">${options.esc(error.message)}</p>
      `;
    }
  }

  function confirmArchive(container, productId, productName) {
    const dialog = container.querySelector('#delete-product-dialog');
    container.querySelector('#delete-dialog-copy').textContent =
      `Archive “${productName}”? It will be hidden from the active list, but its stock history will be kept.`;
    const button = container.querySelector('#confirm-delete-product');
    button.dataset.productId = productId;
    dialog.showModal();
  }

  async function archiveProduct(container, options, button) {
    const productId = button.dataset.productId;
    button.disabled = true;
    try {
      await options.api(`/api/products/${encodeURIComponent(productId)}`, { method: 'DELETE' });
      container.querySelector('#delete-product-dialog').close();
      options.toast('Product archived. Its history has been kept.');
      await loadProducts(container, options);
    } catch (error) {
      options.toast(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  function bindEvents(container, options) {
    const search = container.querySelector('#products-search');
    search.addEventListener('input', () => {
      window.clearTimeout(searchTimer);
      state.search = search.value.trim();
      searchTimer = window.setTimeout(() => loadProducts(container, options), 300);
    });

    container.querySelector('#products-category').addEventListener('change', (event) => {
      state.categoryId = event.target.value;
      loadProducts(container, options);
    });
    container.querySelector('#products-status').addEventListener('change', (event) => {
      state.status = event.target.value;
      loadProducts(container, options);
    });

    container.querySelector('#new-category-button')?.addEventListener('click', () => {
      openCategoryDialog(container);
    });
    container.querySelector('#new-product-button')?.addEventListener('click', () => {
      window.SimsProductForm.openCreate(options, {
        onSaved: () => loadProducts(container, options),
      });
    });

    container.querySelector('#new-category-form').addEventListener('submit', (event) => {
      saveCategory(container, options, event);
    });

    container.querySelectorAll('[data-close-dialog]').forEach((button) => {
      button.addEventListener('click', () => {
        container.querySelector(`#${button.dataset.closeDialog}`).close();
      });
    });

    container.querySelector('#confirm-delete-product').addEventListener('click', (event) => {
      archiveProduct(container, options, event.currentTarget);
    });

    container.querySelector('#products-table-body').addEventListener('click', (event) => {
      const button = event.target.closest('[data-action]');
      if (!button) return;

      const { action, id, name } = button.dataset;
      if (action === 'view') showProductDetails(container, options, id);
      if (action === 'delete') confirmArchive(container, id, name);
      if (action === 'edit') {
        window.SimsProductForm.openEdit(id, options, {
          onSaved: () => loadProducts(container, options),
        });
      }
    });

    container.querySelectorAll('dialog').forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
      });
    });

    container.querySelector('#products-toolbar').addEventListener('submit', (event) => {
      event.preventDefault();
    });
  }

  async function prepare(options) {
    try {
      await loadCategories(options);
    } catch (error) {
      options.toast(error.message, 'error');
      state.categories = [];
    }
  }

  async function render(container, options) {
    const currentRender = ++renderId;
    getFiltersFromHash();
    if (state.categories.length === 0) await prepare(options);
    if (currentRender !== renderId || !container.isConnected) return;
    renderScreen(container, options, currentRender);

    const query = new URLSearchParams(window.location.hash.split('?')[1] || '');
    if (query.get('new') === '1') {
      window.SimsProductForm.openCreate(options, {
        barcode: query.get('barcode') || '',
        onSaved: () => loadProducts(container, options),
      });
    } else if (query.has('edit')) {
      window.SimsProductForm.openEdit(query.get('edit'), options, {
        onSaved: () => loadProducts(container, options),
      });
    }
  }

  function renderScreen(container, options, currentRender) {
    const previousCategory = state.categoryId;
    const query = new URLSearchParams(window.location.hash.split('?')[1] || '');
    state.search = query.get('search') || state.search;
    state.categoryId = previousCategory;

    container.innerHTML = `
      ${createDialogs(options)}
      <div class="page-heading products-heading">
        <div>
          <h1 class="page-title">Products</h1>
          <p class="page-subtitle">Manage the items you keep in stock at your store.</p>
        </div>
        <div class="products-heading-actions">
          ${options.user?.role === 'admin'
            ? '<button id="new-category-button" class="button button-outline" type="button"><span aria-hidden="true">＋</span> New category</button><button id="new-product-button" class="button button-amber" type="button"><span aria-hidden="true">＋</span> Add product</button>'
            : ''}
        </div>
      </div>
      <form id="products-toolbar" class="products-toolbar" role="search">
        <label class="products-search">
          <span aria-hidden="true">⌕</span>
          <input id="products-search" class="form-control" type="search" value="${options.esc(state.search)}"
            placeholder="Search name, brand, description, SKU or barcode..." aria-label="Search products">
        </label>
        <label class="visually-hidden" for="products-category">Filter by category</label>
        <select id="products-category" class="form-select products-filter">
          <option value="">All categories</option>
          ${state.categories.map((category) => `<option value="${options.esc(category.category_id)}"${String(state.categoryId) === String(category.category_id) ? ' selected' : ''}>${options.esc(category.name)}</option>`).join('')}
        </select>
        <label class="visually-hidden" for="products-status">Filter by stock status</label>
        <select id="products-status" class="form-select products-filter">
          <option value="">All stock levels</option>
          <option value="low"${state.status === 'low' ? ' selected' : ''}>Low stock</option>
          <option value="out"${state.status === 'out' ? ' selected' : ''}>Out of stock</option>
          <option value="ok"${state.status === 'ok' ? ' selected' : ''}>In stock</option>
        </select>
        <span id="products-result-count" class="products-results" aria-live="polite">Loading…</span>
      </form>
      <section class="products-card" aria-label="Product list">
        <div class="products-table-wrap">
          <table class="products-table">
            <thead>
              <tr><th>Product</th><th>SKU</th><th>Category</th><th>Quantity</th><th>Unit price</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody id="products-table-body">
              <tr><td colspan="7"><div class="products-empty">Loading products…</div></td></tr>
            </tbody>
          </table>
        </div>
      </section>
    `;

    bindEvents(container, options);
    loadProducts(container, options, currentRender);
  }

  // The router calls this method once the products view is selected.
  window.SimsProducts = { render };
})();
