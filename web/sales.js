(() => {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = 'sales.css';
  document.head.append(stylesheet);

  let renderId = 0;
  let products = [];
  let cart = [];
  let options;
  let searchTimer;

  const money = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 2,
  });
  const count = new Intl.NumberFormat('en-NG');

  function productCode(product) {
    return product.barcode_value || product.sku || `Product ${product.product_id}`;
  }

  function availableStock(product) {
    return Math.max(0, Number(product.quantity) || 0);
  }

  function renderProductResults(term = '') {
    const list = document.querySelector('#sales-product-results');
    const query = term.trim().toLocaleLowerCase();
    const matches = products
      .filter((product) => availableStock(product) > 0)
      .filter((product) => !query
        || `${product.name} ${product.sku || ''} ${product.barcode_value || ''}`.toLocaleLowerCase().includes(query))
      .slice(0, 8);

    if (!matches.length) {
      list.innerHTML = `<div class="sales-search-empty">${query
        ? 'No matching in-stock products.'
        : 'No products currently have stock available.'}</div>`;
      return;
    }

    list.innerHTML = matches.map((product) => `
      <button class="sales-product-option" type="button" data-add-product="${options.esc(product.product_id)}">
        <span class="sales-option-main">
          <strong>${options.esc(product.name)}</strong>
          <small>${options.esc(productCode(product))} · ${count.format(availableStock(product))} available</small>
        </span>
        <span class="sales-option-price">${money.format(Number(product.unit_price) || 0)}</span>
        <span class="sales-option-add" aria-hidden="true">＋</span>
      </button>
    `).join('');
  }

  function renderCart() {
    const body = document.querySelector('#sales-cart-body');
    const total = document.querySelector('#sales-cart-total');
    const itemCount = document.querySelector('#sales-cart-count');
    const submit = document.querySelector('#complete-sale-button');
    if (!body || !total || !itemCount || !submit) return;

    const totalUnits = cart.reduce((sum, item) => sum + item.quantity, 0);
    const totalPrice = cart.reduce((sum, item) => sum + item.quantity * Number(item.unit_price), 0);
    itemCount.textContent = `${count.format(totalUnits)} ${totalUnits === 1 ? 'item' : 'items'}`;
    total.textContent = money.format(totalPrice);
    submit.disabled = cart.length === 0;

    if (!cart.length) {
      body.innerHTML = `
        <div class="sales-cart-empty">
          <span aria-hidden="true">▣</span>
          <strong>Your sale is empty</strong>
          <p>Search for a product or scan its code to add it here.</p>
        </div>
      `;
      return;
    }

    body.innerHTML = cart.map((item) => `
      <article class="sales-cart-item">
        <div class="sales-cart-item-heading">
          <div><strong>${options.esc(item.name)}</strong><small>${money.format(Number(item.unit_price))} each · ${count.format(item.quantity_available)} available</small></div>
          <button class="sales-remove-item" type="button" data-remove-product="${options.esc(item.product_id)}" aria-label="Remove ${options.esc(item.name)}">×</button>
        </div>
        <div class="sales-cart-item-bottom">
          <div class="sales-quantity-control" aria-label="Quantity for ${options.esc(item.name)}">
            <button type="button" data-quantity-action="decrease" data-product-id="${options.esc(item.product_id)}" aria-label="Decrease quantity">−</button>
            <span>${count.format(item.quantity)}</span>
            <button type="button" data-quantity-action="increase" data-product-id="${options.esc(item.product_id)}"
              aria-label="Increase quantity" ${item.quantity >= Number(item.quantity_available) ? 'disabled' : ''}>＋</button>
          </div>
          <strong class="sales-line-total">${money.format(item.quantity * Number(item.unit_price))}</strong>
        </div>
        ${item.quantity > Number(item.quantity_available)
          ? '<p class="sales-cart-warning" role="alert">Quantity exceeds the latest available stock.</p>'
          : ''}
      </article>
    `).join('');
  }

  function renderRecentSales(sales) {
    const body = document.querySelector('#recent-sales-body');
    const badge = document.querySelector('#recent-sales-count');
    if (!body || !badge) return;

    badge.textContent = `${count.format(sales.length)} ${sales.length === 1 ? 'sale' : 'sales'}`;
    if (!sales.length) {
      body.innerHTML = '<div class="sales-history-empty">Completed sales will appear here.</div>';
      return;
    }

    body.innerHTML = sales.slice(0, 8).map((sale) => `
      <article class="recent-sale-row">
        <span class="recent-sale-icon" aria-hidden="true">✓</span>
        <span class="recent-sale-description">
          <strong>Sale #${options.esc(sale.sale_id)}</strong>
          <small>${count.format(sale.item_count)} ${Number(sale.item_count) === 1 ? 'line item' : 'line items'} · ${options.esc(sale.user_name)}</small>
        </span>
        <span class="recent-sale-total">${money.format(Number(sale.total) || 0)}</span>
      </article>
    `).join('');
  }

  function renderReceipt(sale) {
    const dialog = document.querySelector('#sale-receipt-dialog');
    const contents = document.querySelector('#sale-receipt-content');
    contents.innerHTML = `
      <div class="sale-receipt-heading">
        <span class="sale-receipt-check" aria-hidden="true">✓</span>
        <p class="sales-eyebrow">SALE COMPLETED</p>
        <h2 id="sale-receipt-title">Thank you</h2>
        <p>Sale #${options.esc(sale.sale_id)} has been saved and stock has been updated.</p>
      </div>
      <div class="sale-receipt-lines">
        ${sale.items.map((item) => `
          <div class="sale-receipt-line">
            <span><strong>${options.esc(item.name)}</strong><small>${count.format(item.quantity)} × ${money.format(Number(item.price))}</small></span>
            <strong>${money.format(item.quantity * Number(item.price))}</strong>
          </div>
        `).join('')}
      </div>
      <div class="sale-receipt-total"><span>Total</span><strong>${money.format(Number(sale.total) || 0)}</strong></div>
      <p class="sale-receipt-time">${new Intl.DateTimeFormat('en-NG', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date())}</p>
      <div class="sale-receipt-actions">
        <button class="button button-outline" type="button" data-close-receipt>Close</button>
        <button class="button button-primary" type="button" id="print-sale-receipt">Print receipt</button>
      </div>
    `;
    dialog.showModal();
    dialog.querySelectorAll('[data-close-receipt]').forEach((button) => {
      button.addEventListener('click', () => dialog.close());
    });
    dialog.querySelector('#print-sale-receipt').addEventListener('click', () => window.print());
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    }, { once: true });
  }

  async function addByCode(code) {
    const normalized = code.trim();
    if (!normalized) return;

    try {
      const result = await options.api(`/api/products/barcode/${encodeURIComponent(normalized)}`);
      addProduct(result.product);
      const input = document.querySelector('#sales-product-search');
      input.value = '';
      input.focus();
    } catch (error) {
      options.toast(error.message, 'error');
    }
  }

  function addProduct(product) {
    if (availableStock(product) <= 0) {
      options.toast(`${product.name} is out of stock.`, 'error');
      return;
    }

    const existing = cart.find((item) => String(item.product_id) === String(product.product_id));
    if (existing) {
      if (existing.quantity >= availableStock(product)) {
        options.toast(`Only ${count.format(availableStock(product))} units of ${product.name} are available.`, 'error');
        return;
      }
      existing.quantity += 1;
      existing.quantity_available = availableStock(product);
    } else {
      cart.push({
        product_id: product.product_id,
        name: product.name,
        unit_price: Number(product.unit_price) || 0,
        quantity: 1,
        quantity_available: availableStock(product),
      });
    }
    renderCart();
  }

  function updateQuantity(productId, delta) {
    const item = cart.find((line) => String(line.product_id) === String(productId));
    if (!item) return;
    const available = Number(item.quantity_available);
    const nextQuantity = item.quantity + delta;
    if (nextQuantity < 1) {
      cart = cart.filter((line) => String(line.product_id) !== String(productId));
    } else if (nextQuantity <= available) {
      item.quantity = nextQuantity;
    } else {
      options.toast(`Only ${count.format(available)} units are available.`, 'error');
    }
    renderCart();
  }

  async function completeSale(currentRender) {
    const error = document.querySelector('#sale-checkout-error');
    const button = document.querySelector('#complete-sale-button');
    error.hidden = true;
    if (!cart.length) return;

    const invalidItem = cart.find((item) => item.quantity > Number(item.quantity_available));
    if (invalidItem) {
      error.textContent = `There is not enough stock for ${invalidItem.name}. Remove or reduce its quantity.`;
      error.hidden = false;
      return;
    }

    button.disabled = true;
    button.textContent = 'Completing sale…';
    try {
      const result = await options.api('/api/sales', {
        method: 'POST',
        body: JSON.stringify({
          items: cart.map((item) => ({
            product_id: Number(item.product_id),
            quantity: item.quantity,
          })),
        }),
      });
      if (currentRender !== renderId) return;

      cart = [];
      renderCart();
      const sale = result.sale;
      options.toast(`Sale #${sale.sale_id} completed.`);
      renderReceipt(sale);
      try {
        await refreshPage(currentRender);
      } catch (refreshError) {
        options.toast(`Sale #${sale.sale_id} was completed, but the latest product and sale lists could not be refreshed: ${refreshError.message}`, 'error');
      }
    } catch (requestError) {
      error.textContent = requestError.message;
      error.hidden = false;
      try {
        await loadProducts(currentRender);
      } catch (refreshError) {
        error.textContent += ` Available stock could not be refreshed: ${refreshError.message}`;
      }
    } finally {
      if (button.isConnected) {
        button.disabled = cart.length === 0;
        button.textContent = 'Complete sale';
      }
    }
  }

  async function loadProducts(currentRender) {
    const result = await options.api('/api/products');
    if (currentRender !== renderId || !document.querySelector('#sales-product-results')) return;
    products = Array.isArray(result.products) ? result.products : [];
    cart.forEach((item) => {
      const current = products.find((product) => String(product.product_id) === String(item.product_id));
      item.quantity_available = current ? availableStock(current) : 0;
    });
    renderProductResults(document.querySelector('#sales-product-search').value);
    renderCart();
  }

  async function refreshPage(currentRender) {
    const [productResult, salesResult] = await Promise.all([
      options.api('/api/products'),
      options.api('/api/sales'),
    ]);
    if (currentRender !== renderId || !document.querySelector('#sales-product-results')) return;
    products = Array.isArray(productResult.products) ? productResult.products : [];
    renderProductResults(document.querySelector('#sales-product-search').value);
    renderRecentSales(Array.isArray(salesResult.sales) ? salesResult.sales : []);
  }

  function bindEvents(container, currentRender) {
    const search = container.querySelector('#sales-product-search');
    search.addEventListener('input', () => {
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => renderProductResults(search.value), 160);
    });
    search.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const code = search.value.trim();
        if (code) addByCode(code);
      }
    });

    container.querySelector('#sales-product-results').addEventListener('click', (event) => {
      const button = event.target.closest('[data-add-product]');
      if (!button) return;
      const product = products.find((item) => String(item.product_id) === button.dataset.addProduct);
      if (product) addProduct(product);
    });

    container.querySelector('#sales-cart-body').addEventListener('click', (event) => {
      const removeButton = event.target.closest('[data-remove-product]');
      if (removeButton) {
        cart = cart.filter((item) => String(item.product_id) !== removeButton.dataset.removeProduct);
        renderCart();
        return;
      }

      const quantityButton = event.target.closest('[data-quantity-action]');
      if (quantityButton) {
        const delta = quantityButton.dataset.quantityAction === 'increase' ? 1 : -1;
        updateQuantity(quantityButton.dataset.productId, delta);
      }
    });

    container.querySelector('#sales-checkout-form').addEventListener('submit', (event) => {
      event.preventDefault();
      completeSale(currentRender);
    });
  }

  async function render(container, renderOptions) {
    const thisRender = ++renderId;
    options = renderOptions;
    cart = [];
    products = [];
    container.innerHTML = '<div class="sales-loading" role="status">Loading products and recent sales…</div>';

    try {
      const [productResult, salesResult] = await Promise.all([
        options.api('/api/products'),
        options.api('/api/sales'),
      ]);
      if (thisRender !== renderId || !container.isConnected) return;
      products = Array.isArray(productResult.products) ? productResult.products : [];
      const sales = Array.isArray(salesResult.sales) ? salesResult.sales : [];

      container.innerHTML = `
        <div class="page-heading sales-page-heading">
          <div>
            <p class="sales-eyebrow">POINT OF SALE</p>
            <h1 class="page-title">Sales</h1>
            <p class="page-subtitle">Add products to a sale and complete checkout. Stock changes are recorded together with the sale.</p>
          </div>
          <span class="sales-secure-note"><span aria-hidden="true">✓</span> Stock checked at checkout</span>
        </div>

        <div class="sales-workspace">
          <section class="sales-product-card" aria-labelledby="sales-products-title">
            <div class="sales-section-heading">
              <div><h2 id="sales-products-title">Add products</h2><p>Search by name, SKU, or scan a barcode.</p></div>
              <span class="sales-stock-count">${count.format(products.filter((product) => availableStock(product) > 0).length)} in stock</span>
            </div>
            <label class="sales-search-box">
              <span aria-hidden="true">⌕</span>
              <input id="sales-product-search" class="form-control" type="search"
                placeholder="Search or scan a product code..." autocomplete="off" aria-label="Search or scan products">
              <kbd>↵</kbd>
            </label>
            <div id="sales-product-results" class="sales-product-results"></div>
          </section>

          <section class="sales-checkout-card" aria-labelledby="sales-cart-title">
            <div class="sales-section-heading sales-cart-heading">
              <div><h2 id="sales-cart-title">Current sale</h2><p id="sales-cart-count">0 items</p></div>
              <span class="sales-cart-icon" aria-hidden="true">▣</span>
            </div>
              <div id="sale-checkout-error" class="sales-checkout-error" role="alert" hidden></div>
            <div id="sales-checkout-error" class="sales-checkout-error" role="alert" hidden></div>
            <form id="sales-checkout-form">
              <div id="sales-cart-body" class="sales-cart-body"></div>
              <div class="sales-checkout-total"><span>Total</span><strong id="sales-cart-total">${money.format(0)}</strong></div>
              <button id="complete-sale-button" class="button button-primary sales-complete-button" type="submit" disabled>Complete sale</button>
              <p class="sales-checkout-footnote">All items are checked and recorded in one database transaction.</p>
            </form>
          </section>
        </div>

        <section class="recent-sales-card" aria-labelledby="recent-sales-title">
          <div class="sales-section-heading">
            <div><h2 id="recent-sales-title">Recent sales</h2><p>Latest completed sales at this store.</p></div>
            <span id="recent-sales-count" class="sales-history-count"></span>
          </div>
          <div id="recent-sales-body" class="recent-sales-list"></div>
        </section>

        <dialog id="sale-receipt-dialog" class="sale-receipt-dialog" aria-labelledby="sale-receipt-title">
          <div id="sale-receipt-content"></div>
        </dialog>
      `;

      renderProductResults();
      renderCart();
      renderRecentSales(sales);
      bindEvents(container, thisRender);
    } catch (error) {
      if (thisRender !== renderId || !container.isConnected) return;
      container.innerHTML = `
        <div class="sales-load-error" role="alert">
          <div><h2>Sales page unavailable</h2><p>${options.esc(error.message)}</p></div>
          <button class="button button-outline" id="sales-page-retry" type="button">Try again</button>
        </div>
      `;
      container.querySelector('#sales-page-retry').addEventListener('click', () => render(container, options));
    }
  }

  window.SimsSales = { render };
})();
