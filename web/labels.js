(() => {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = 'labels.css';
  document.head.append(stylesheet);

  let renderId = 0;
  let products = [];
  let selectedIds = new Set();
  let searchTerm = '';
  let copiesPerProduct = 1;
  let options;
  let barcodeLibraryPromise;
  let qrLibraryPromise;
  let previewGeneration = 0;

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
      script.onerror = () => reject(new Error('Could not load barcode and QR libraries. Check your internet connection and try again.'));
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

  function currentProducts() {
    return products.filter((product) => selectedIds.has(String(product.product_id)));
  }

  function getVisibleProducts() {
    const query = searchTerm.trim().toLocaleLowerCase();
    return products.filter((product) => !query
      || `${product.name} ${product.sku || ''} ${product.barcode_value || ''}`.toLocaleLowerCase().includes(query));
  }

  function renderProductList() {
    const list = document.querySelector('#label-product-list');
    const visibleProducts = getVisibleProducts();
    if (!list) return;

    if (!visibleProducts.length) {
      list.innerHTML = `<div class="label-list-empty">${searchTerm
        ? 'No products match your search.'
        : 'No active products are available to label.'}</div>`;
      return;
    }

    list.innerHTML = visibleProducts.map((product) => `
      <label class="label-product-option">
        <input type="checkbox" value="${options.esc(product.product_id)}"
          ${selectedIds.has(String(product.product_id)) ? 'checked' : ''}>
        <span class="label-product-check" aria-hidden="true">✓</span>
        <span class="label-product-description">
          <strong>${options.esc(product.name)}</strong>
          <small>${options.esc(product.barcode_value || 'No barcode value')} · SKU ${options.esc(product.sku || '—')}</small>
        </span>
        <span class="label-product-price">${new Intl.NumberFormat('en-NG', {
          style: 'currency',
          currency: 'NGN',
          maximumFractionDigits: 2,
        }).format(Number(product.unit_price) || 0)}</span>
      </label>
    `).join('');
  }

  function labelMarkup(product, index) {
    return `
      <article class="printable-label" data-label-product="${options.esc(product.product_id)}">
        <strong class="print-label-name">${options.esc(product.name)}</strong>
        <span class="print-label-price">${new Intl.NumberFormat('en-NG', {
          style: 'currency',
          currency: 'NGN',
          maximumFractionDigits: 2,
        }).format(Number(product.unit_price) || 0)}</span>
        <svg id="label-barcode-${index}" class="label-barcode" aria-label="Barcode for ${options.esc(product.barcode_value)}"></svg>
        <div id="label-qr-${index}" class="label-qr" aria-label="QR code for ${options.esc(product.barcode_value)}"></div>
        <span class="print-label-code">${options.esc(product.barcode_value)}</span>
      </article>
    `;
  }

  function setPrintButtonState(isReady, message = '') {
    const button = document.querySelector('#print-labels-button');
    const status = document.querySelector('#label-generation-status');
    if (button) button.disabled = !isReady;
    if (status) {
      status.textContent = message;
      status.hidden = !message;
      status.classList.toggle('label-generation-error', Boolean(message) && !isReady);
    }
  }

  async function renderPreviews() {
    const thisPreview = ++previewGeneration;
    const preview = document.querySelector('#label-preview-list');
    const selected = currentProducts();
    const selectedCount = document.querySelector('#selected-label-count');
    const totalCount = document.querySelector('#total-label-count');
    const copiesInput = document.querySelector('#label-copies');
    if (!preview || !selectedCount || !totalCount || !copiesInput) return;

    const totalLabels = selected.length * copiesPerProduct;
    selectedCount.textContent = `${selected.length} ${selected.length === 1 ? 'product' : 'products'} selected`;
    totalCount.textContent = `${totalLabels} ${totalLabels === 1 ? 'label' : 'labels'} to print`;

    if (!selected.length) {
      preview.innerHTML = `
        <div class="labels-preview-empty">
          <span aria-hidden="true">▧</span>
          <strong>No products selected</strong>
          <p>Choose one or more products from the list to prepare barcode and QR labels.</p>
        </div>
      `;
      setPrintButtonState(false);
      return;
    }

    preview.innerHTML = selected.map((product, index) => labelMarkup(product, index)).join('');
    setPrintButtonState(false, 'Preparing barcode and QR labels…');

    try {
      const [JsBarcode, QRCode] = await Promise.all([loadBarcodeLibrary(), loadQrLibrary()]);
      if (thisPreview !== previewGeneration || !preview.isConnected) return;

      selected.forEach((product, index) => {
        const code = String(product.barcode_value || '').trim();
        if (!code) throw new Error(`${product.name} does not have a barcode value.`);
        JsBarcode(document.querySelector(`#label-barcode-${index}`), code, {
          format: 'CODE128',
          displayValue: false,
          height: 48,
          margin: 0,
          width: 1.6,
          lineColor: '#17233b',
        });
        const qrElement = document.querySelector(`#label-qr-${index}`);
        qrElement.replaceChildren();
        new QRCode(qrElement, {
          text: code,
          width: 92,
          height: 92,
          colorDark: '#17233b',
          colorLight: '#ffffff',
          correctLevel: QRCode.CorrectLevel.M,
        });
      });

      if (thisPreview === previewGeneration) setPrintButtonState(true, '');
    } catch (error) {
      if (thisPreview === previewGeneration) setPrintButtonState(false, error.message);
    }
  }

  function updateSelection(productId, isSelected) {
    if (isSelected) selectedIds.add(String(productId));
    else selectedIds.delete(String(productId));
    renderProductList();
    renderPreviews();
  }

  function selectVisibleProducts(checked) {
    getVisibleProducts().forEach((product) => {
      if (checked) selectedIds.add(String(product.product_id));
      else selectedIds.delete(String(product.product_id));
    });
    renderProductList();
    renderPreviews();
  }

  function bindEvents(root) {
    root.querySelector('#label-product-search').addEventListener('input', (event) => {
      searchTerm = event.currentTarget.value;
      renderProductList();
    });

    root.querySelector('#label-product-list').addEventListener('change', (event) => {
      const checkbox = event.target.closest('input[type="checkbox"]');
      if (checkbox) updateSelection(checkbox.value, checkbox.checked);
    });

    root.querySelector('#select-visible-labels').addEventListener('click', () => selectVisibleProducts(true));
    root.querySelector('#clear-selected-labels').addEventListener('click', () => {
      selectedIds.clear();
      renderProductList();
      renderPreviews();
    });

    root.querySelector('#label-copies').addEventListener('change', (event) => {
      const copies = Number(event.currentTarget.value);
      if (!Number.isInteger(copies) || copies < 1 || copies > 20) {
        event.currentTarget.value = String(copiesPerProduct);
        options.toast('Choose between 1 and 20 copies per product.', 'error');
        return;
      }
      copiesPerProduct = copies;
      renderPreviews();
    });

    root.querySelector('#print-labels-button').addEventListener('click', () => {
      const printArea = document.querySelector('#label-print-area');
      const selected = currentProducts();
      printArea.innerHTML = selected.flatMap((product) => Array.from(
        { length: copiesPerProduct },
        (_, index) => labelMarkup(product, `print-${product.product_id}-${index}`),
      )).join('');

      Promise.all([loadBarcodeLibrary(), loadQrLibrary()])
        .then(([JsBarcode, QRCode]) => {
          const labelNodes = [...printArea.querySelectorAll('.printable-label')];
          labelNodes.forEach((label) => {
            const product = selected.find((item) => String(item.product_id) === label.dataset.labelProduct);
            if (!product) return;
            const code = String(product.barcode_value || '').trim();
            JsBarcode(label.querySelector('.label-barcode'), code, {
              format: 'CODE128',
              displayValue: false,
              height: 48,
              margin: 0,
              width: 1.6,
              lineColor: '#17233b',
            });
            new QRCode(label.querySelector('.label-qr'), {
              text: code,
              width: 92,
              height: 92,
              colorDark: '#17233b',
              colorLight: '#ffffff',
              correctLevel: QRCode.CorrectLevel.M,
            });
          });
          window.setTimeout(() => window.print(), 150);
        })
        .catch((error) => {
          options.toast(error.message, 'error');
        });
    });

    root.querySelector('#retry-label-generation').addEventListener('click', renderPreviews);
  }

  async function render(target, renderOptions) {
    const thisRender = ++renderId;
    options = renderOptions;
    products = [];
    selectedIds = new Set();
    searchTerm = '';
    copiesPerProduct = 1;

    const params = new URLSearchParams(window.location.hash.split('?')[1] || '');
    const requestedId = params.get('product_id');

    target.innerHTML = '<div class="labels-loading" role="status">Loading products…</div>';
    try {
      const result = await options.api('/api/products');
      if (thisRender !== renderId || !target.isConnected) return;
      products = Array.isArray(result.products) ? result.products : [];
      if (requestedId && products.some((product) => String(product.product_id) === requestedId)) {
        selectedIds.add(requestedId);
      }

      target.innerHTML = `
        <div class="page-heading labels-page-heading">
          <div>
            <p class="labels-eyebrow">PRODUCT IDENTIFICATION</p>
            <h1 class="page-title">Print labels</h1>
            <p class="page-subtitle">Create Code128 barcode and QR labels using each product’s barcode value.</p>
          </div>
          <button id="print-labels-button" class="button button-primary labels-print-button" type="button" disabled>
            <span aria-hidden="true">▧</span> Print selected labels
          </button>
        </div>

        <div class="labels-layout">
          <section class="labels-selection-card" aria-labelledby="labels-selection-title">
            <div class="labels-section-heading">
              <div><h2 id="labels-selection-title">Choose products</h2><p>Select products to include on the print sheet.</p></div>
              <span class="labels-product-count">${products.length} active</span>
            </div>
            <label class="labels-search">
              <span aria-hidden="true">⌕</span>
              <input id="label-product-search" class="form-control" type="search"
                placeholder="Search name, barcode or SKU..." aria-label="Search products for labels">
            </label>
            <div class="labels-selection-actions">
              <button id="select-visible-labels" type="button">Select visible</button>
              <button id="clear-selected-labels" type="button">Clear selection</button>
            </div>
            <div id="label-product-list" class="label-product-list"></div>
          </section>

          <section class="labels-preview-card" aria-labelledby="label-preview-title">
            <div class="labels-section-heading labels-preview-heading">
              <div><h2 id="label-preview-title">Label preview</h2><p>Code128 and QR use the same barcode value.</p></div>
            </div>
            <div class="labels-print-settings">
              <label for="label-copies">Copies per product</label>
              <input id="label-copies" class="form-control" type="number" value="1" min="1" max="20" step="1">
              <span id="selected-label-count">0 products selected</span>
            </div>
            <p id="label-generation-status" class="label-generation-status" role="status" hidden></p>
            <button id="retry-label-generation" class="label-retry-button" type="button">Retry label generation</button>
            <div id="label-preview-list" class="label-preview-list"></div>
            <div class="labels-preview-footer"><span id="total-label-count">0 labels to print</span></div>
          </section>
        </div>
        <div id="label-print-area" class="label-print-area" aria-hidden="true"></div>
      `;

      bindEvents(target);
      renderProductList();
      renderPreviews();
    } catch (error) {
      if (thisRender !== renderId || !target.isConnected) return;
      target.innerHTML = `
        <div class="labels-load-error" role="alert">
          <div><h2>Labels are unavailable</h2><p>${options.esc(error.message)}</p></div>
          <button class="button button-outline" id="retry-labels-page" type="button">Try again</button>
        </div>
      `;
      target.querySelector('#retry-labels-page').addEventListener('click', () => render(target, options));
    }
  }

  window.SimsLabels = { render };
})();
