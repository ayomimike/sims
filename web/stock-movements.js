(() => {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = 'stock-movements.css';
  document.head.append(stylesheet);

  let renderId = 0;
  let currentProduct = null;
  let currentType = 'IN';

  const quantityFormat = new Intl.NumberFormat('en-NG');
  const moneyFormat = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 2,
  });

  function transactionDate(value) {
    const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
    const date = new Date(normalized);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';
    return new Intl.DateTimeFormat('en-NG', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  }

  function stockLevel(product) {
    const quantity = Number(product.quantity);
    const reorderLevel = Number(product.reorder_level);
    if (quantity === 0) return { text: 'Out of stock', className: 'out' };
    if (quantity <= reorderLevel) return { text: 'Low stock', className: 'low' };
    return { text: 'In stock', className: 'in' };
  }

  function renderProductChoices(products, esc, selectedId) {
    return products.map((product) => `
      <option value="${esc(product.product_id)}"${String(product.product_id) === String(selectedId) ? ' selected' : ''}>
        ${esc(product.name)} · ${esc(product.barcode_value || product.sku || `Product ${product.product_id}`)}
      </option>
    `).join('');
  }

  function renderSummary(product, esc, quantity = 0) {
    const content = document.querySelector('#stock-product-summary');
    const preview = document.querySelector('#stock-balance-preview');
    if (!content || !preview) return;

    if (!product) {
      content.innerHTML = '<p class="stock-summary-empty">Select a product or look it up by barcode to see its current balance.</p>';
      preview.textContent = '—';
      return;
    }

    const balance = Number(product.quantity);
    const change = Number.isSafeInteger(quantity) && quantity > 0 ? quantity : 0;
    const nextBalance = currentType === 'IN' ? balance + change : balance - change;
    const status = stockLevel(product);
    content.innerHTML = `
      <div class="stock-product-heading">
        <span class="stock-product-icon" aria-hidden="true">▤</span>
        <div><strong>${esc(product.name)}</strong><small>${esc(product.barcode_value || product.sku || 'No product code')}</small></div>
      </div>
      <div class="stock-summary-stats">
        <div><span>Current quantity</span><strong>${quantityFormat.format(balance)}</strong></div>
        <div><span>Reorder level</span><strong>${quantityFormat.format(product.reorder_level)}</strong></div>
        <span class="product-status ${status.className}">${status.text}</span>
      </div>
    `;
    preview.textContent = change ? quantityFormat.format(nextBalance) : quantityFormat.format(balance);
    preview.classList.toggle('stock-negative-preview', nextBalance < 0);
  }

  function renderHistory(transactions, esc) {
    const body = document.querySelector('#stock-history-body');
    const count = document.querySelector('#stock-history-count');
    if (!body || !count) return;

    const matching = transactions.filter((transaction) => transaction.type === currentType);
    count.textContent = `${quantityFormat.format(matching.length)} ${matching.length === 1 ? 'movement' : 'movements'}`;
    if (!matching.length) {
      body.innerHTML = `<tr><td colspan="5"><div class="stock-empty">No ${currentType === 'IN' ? 'stock-in' : 'stock-out'} movements recorded yet.</div></td></tr>`;
      return;
    }

    body.innerHTML = matching.map((transaction) => `
      <tr>
        <td><strong>${esc(transaction.product_name)}</strong><small>${esc(transaction.barcode_value || 'No code')}</small></td>
        <td><span class="movement-badge movement-${esc(transaction.type.toLowerCase())}">${esc(transaction.type === 'IN' ? 'Stock in' : 'Stock out')}</span></td>
        <td>${quantityFormat.format(transaction.quantity)}</td>
        <td>${quantityFormat.format(transaction.balance_after)}</td>
        <td><strong>${esc(transaction.user_name)}</strong><small>${esc(transactionDate(transaction.created_at))}</small></td>
      </tr>
    `).join('');
  }

  function renderScreen(container, options, type, products, transactions, currentRender) {
    const isStockIn = type === 'IN';
    const query = new URLSearchParams(window.location.hash.split('?')[1] || '');
    const initialProductId = query.get('product_id') || '';
    const title = isStockIn ? 'Stock in' : 'Stock out';
    const action = isStockIn ? 'Record stock in' : 'Record stock out';

    container.innerHTML = `
      <div class="page-heading stock-page-heading">
        <div>
          <p class="stock-eyebrow">${isStockIn ? 'GOODS RECEIVED' : 'STOCK MOVEMENT'}</p>
          <h1 class="page-title">${title}</h1>
          <p class="page-subtitle">${isStockIn
            ? 'Record new stock arriving at your store. Each entry is saved in the permanent movement history.'
            : 'Record stock leaving your store. SIMS checks the available quantity before saving.'}</p>
        </div>
        <a class="button button-outline stock-switch-link" href="${isStockIn ? '#/stock-out' : '#/stock-in'}">
          ${isStockIn ? '↗ Stock out' : '↙ Stock in'}
        </a>
      </div>

      <div class="stock-workspace">
        <section class="stock-entry-card" aria-labelledby="stock-entry-title">
          <div class="stock-card-heading">
            <div>
              <h2 id="stock-entry-title">${action}</h2>
              <p>${isStockIn ? 'Choose the item and quantity received.' : 'Choose the item and quantity removed.'}</p>
            </div>
            <span class="stock-type-icon ${isStockIn ? 'stock-type-in' : 'stock-type-out'}" aria-hidden="true">${isStockIn ? '↙' : '↗'}</span>
          </div>

          <div id="stock-form-error" class="stock-form-message stock-form-error" role="alert" hidden></div>
          <div id="stock-form-success" class="stock-form-message stock-form-success" role="status" hidden></div>

          <form id="stock-movement-form" novalidate>
            <div class="stock-field">
              <label for="stock-product">Product <span aria-hidden="true">*</span></label>
              <select id="stock-product" class="form-select" required>
                <option value="">Select a product</option>
                ${renderProductChoices(products, options.esc, initialProductId)}
              </select>
              <small id="stock-product-error" class="stock-field-error"></small>
            </div>

            <div class="stock-code-lookup">
              <label for="stock-code">Or look up by barcode / SKU</label>
              <div class="stock-code-control">
                <input id="stock-code" class="form-control" type="text" maxlength="120"
                  placeholder="Scan or enter product code" autocomplete="off">
                <button id="stock-lookup-button" class="button button-outline" type="button">Find</button>
              </div>
              <small id="stock-code-error" class="stock-field-error"></small>
            </div>

            <div id="stock-product-summary" class="stock-product-summary">
              <p class="stock-summary-empty">Select a product or look it up by barcode to see its current balance.</p>
            </div>

            <div class="stock-field">
              <label for="stock-quantity">Quantity <span aria-hidden="true">*</span></label>
              <input id="stock-quantity" class="form-control" type="number" min="1" step="1"
                inputmode="numeric" placeholder="Enter whole units" required>
              <small id="stock-quantity-error" class="stock-field-error"></small>
            </div>

            <div class="stock-field">
              <label for="stock-note">Note <span class="optional-note">Optional</span></label>
              <textarea id="stock-note" class="form-control" maxlength="250" rows="3"
                placeholder="${isStockIn ? 'For example, supplier delivery reference' : 'For example, damaged goods or store use'}"></textarea>
              <small class="stock-field-help">A short note helps explain this movement in your history.</small>
            </div>

            <div class="stock-balance-preview">
              <span>Balance after this movement</span>
              <strong id="stock-balance-preview">—</strong>
            </div>

            <button id="stock-submit-button" class="button ${isStockIn ? 'button-stock-in' : 'button-stock-out'}" type="submit">
              ${action}
            </button>
          </form>
        </section>

        <section class="stock-history-card" aria-labelledby="stock-history-title">
          <div class="stock-card-heading stock-history-heading">
            <div>
              <h2 id="stock-history-title">Recent ${isStockIn ? 'stock-in' : 'stock-out'} history</h2>
              <p>Latest movements are shown first.</p>
            </div>
            <span id="stock-history-count" class="stock-history-count"></span>
          </div>
          <div class="stock-history-table-wrap">
            <table class="stock-history-table">
              <thead><tr><th>Product</th><th>Movement</th><th>Changed</th><th>New balance</th><th>Recorded by</th></tr></thead>
              <tbody id="stock-history-body">
                <tr><td colspan="5"><div class="stock-empty">Loading movement history…</div></td></tr>
              </tbody>
            </table>
          </div>
          <p class="stock-history-note">Movement history is permanent and cannot be edited or deleted.</p>
        </section>
      </div>
    `;

    currentProduct = products.find((product) => String(product.product_id) === String(initialProductId)) || null;
    renderSummary(currentProduct, options.esc);
    renderHistory(transactions, options.esc);
    bindEvents(container, options, products, currentRender);
  }

  function setFieldError(id, message) {
    const element = document.querySelector(`#${id}`);
    if (element) element.textContent = message;
  }

  function setProduct(product, products, options) {
    currentProduct = product;
    const select = document.querySelector('#stock-product');
    const alreadyListed = products.some((item) => String(item.product_id) === String(product.product_id));
    if (!alreadyListed) {
      const option = document.createElement('option');
      option.value = String(product.product_id);
      option.textContent = `${product.name} · ${product.barcode_value || product.sku || `Product ${product.product_id}`}`;
      select.append(option);
    }
    select.value = String(product.product_id);
    document.querySelector('#stock-code').value = product.barcode_value || product.sku || '';
    setFieldError('stock-product-error', '');
    setFieldError('stock-code-error', '');
    renderSummary(currentProduct, options.esc, Number(document.querySelector('#stock-quantity').value));
  }

  async function lookupProduct(products, options) {
    const input = document.querySelector('#stock-code');
    const code = input.value.trim();
    setFieldError('stock-code-error', '');
    if (!code) {
      setFieldError('stock-code-error', 'Enter or scan a barcode or SKU.');
      input.focus();
      return;
    }

    const button = document.querySelector('#stock-lookup-button');
    button.disabled = true;
    button.textContent = 'Finding…';
    try {
      const result = await options.api(`/api/products/barcode/${encodeURIComponent(code)}`);
      setProduct(result.product, products, options);
    } catch (error) {
      currentProduct = null;
      renderSummary(null, options.esc);
      setFieldError('stock-code-error', error.message);
    } finally {
      button.disabled = false;
      button.textContent = 'Find';
    }
  }

  async function refreshHistory(options, currentRender) {
    const result = await options.api('/api/transactions?limit=100');
    if (currentRender !== renderId || !document.querySelector('#stock-history-body')) return;
    renderHistory(Array.isArray(result.transactions) ? result.transactions : [], options.esc);
  }

  async function submitMovement(event, options, currentRender) {
    event.preventDefault();
    const errorBox = document.querySelector('#stock-form-error');
    const successBox = document.querySelector('#stock-form-success');
    const quantityInput = document.querySelector('#stock-quantity');
    const quantity = Number(quantityInput.value);
    errorBox.hidden = true;
    successBox.hidden = true;
    setFieldError('stock-product-error', '');
    setFieldError('stock-quantity-error', '');

    if (!currentProduct) {
      setFieldError('stock-product-error', 'Select a product or find one by code.');
      document.querySelector('#stock-product').focus();
      return;
    }
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      setFieldError('stock-quantity-error', 'Enter a whole-number quantity greater than zero.');
      quantityInput.focus();
      return;
    }
    if (currentType === 'OUT' && quantity > Number(currentProduct.quantity)) {
      setFieldError('stock-quantity-error', `Only ${quantityFormat.format(currentProduct.quantity)} units are available.`);
      quantityInput.focus();
      return;
    }

    const button = document.querySelector('#stock-submit-button');
    button.disabled = true;
    button.textContent = currentType === 'IN' ? 'Recording stock in…' : 'Recording stock out…';
    try {
      const result = await options.api('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          product_id: Number(currentProduct.product_id),
          type: currentType,
          quantity,
          note: document.querySelector('#stock-note').value.trim() || null,
        }),
      });
      if (currentRender !== renderId) return;

      currentProduct.quantity = result.transaction.quantity;
      renderSummary(currentProduct, options.esc);
      quantityInput.value = '';
      document.querySelector('#stock-note').value = '';
      successBox.textContent = `${currentType === 'IN' ? 'Stock received' : 'Stock removed'} successfully. New balance: ${quantityFormat.format(result.transaction.quantity)}.`;
      successBox.hidden = false;
      options.toast(successBox.textContent);
      await refreshHistory(options, currentRender);
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = currentType === 'IN' ? 'Record stock in' : 'Record stock out';
      }
    }
  }

  function bindEvents(container, options, products, currentRender) {
    const productSelect = container.querySelector('#stock-product');
    productSelect.addEventListener('change', () => {
      currentProduct = products.find((product) => String(product.product_id) === productSelect.value) || null;
      setFieldError('stock-product-error', '');
      container.querySelector('#stock-code').value = currentProduct?.barcode_value || currentProduct?.sku || '';
      renderSummary(currentProduct, options.esc, Number(container.querySelector('#stock-quantity').value));
    });

    container.querySelector('#stock-lookup-button').addEventListener('click', () => {
      lookupProduct(products, options);
    });
    container.querySelector('#stock-code').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        lookupProduct(products, options);
      }
    });
    container.querySelector('#stock-quantity').addEventListener('input', (event) => {
      renderSummary(currentProduct, options.esc, Number(event.currentTarget.value));
      setFieldError('stock-quantity-error', '');
    });
    container.querySelector('#stock-movement-form').addEventListener('submit', (event) => {
      submitMovement(event, options, currentRender);
    });
  }

  async function render(container, options) {
    const thisRender = ++renderId;
    currentType = options.type;
    currentProduct = null;
    container.innerHTML = '<div class="stock-loading" role="status">Loading products and movement history…</div>';

    try {
      const [productResult, transactionResult] = await Promise.all([
        options.api('/api/products'),
        options.api('/api/transactions?limit=100'),
      ]);
      if (thisRender !== renderId || !container.isConnected) return;
      const products = Array.isArray(productResult.products) ? productResult.products : [];
      const transactions = Array.isArray(transactionResult.transactions) ? transactionResult.transactions : [];
      renderScreen(container, options, currentType, products, transactions, thisRender);

      const query = new URLSearchParams(window.location.hash.split('?')[1] || '');
      const barcode = query.get('barcode');
      if (barcode) {
        container.querySelector('#stock-code').value = barcode;
        await lookupProduct(products, options);
      }
    } catch (error) {
      if (thisRender !== renderId || !container.isConnected) return;
      container.innerHTML = `
        <div class="stock-load-error" role="alert">
          <div><h2>Stock movement page unavailable</h2><p>${options.esc(error.message)}</p></div>
          <button class="button button-outline" id="stock-page-retry" type="button">Try again</button>
        </div>
      `;
      container.querySelector('#stock-page-retry').addEventListener('click', () => render(container, options));
    }
  }

  window.SimsStockMovements = { render };
})();
