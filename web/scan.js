(() => {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = 'scan.css';
  document.head.append(stylesheet);

  let renderId = 0;
  let scanId = 0;
  let scannerControls = null;
  let options = null;
  let container = null;

  const number = new Intl.NumberFormat('en-NG');
  const money = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 2,
  });

  function stockStatus(product) {
    const quantity = Number(product.quantity);
    if (quantity === 0) return { text: 'Out of stock', className: 'out' };
    if (quantity <= Number(product.reorder_level)) return { text: 'Low stock', className: 'low' };
    return { text: 'In stock', className: 'in' };
  }

  function setCameraStatus(message, type = '') {
    const status = container?.querySelector('#scan-camera-status');
    if (!status) return;
    status.textContent = message;
    status.className = `scan-camera-status${type ? ` ${type}` : ''}`;
  }

  function stopCamera() {
    scanId += 1;
    scannerControls?.stop();
    scannerControls = null;
    const cameraView = container?.querySelector('.scan-camera-view');
    cameraView?.classList.remove('scan-camera-active');
    const video = container?.querySelector('#scan-camera-video');
    if (video) video.srcObject = null;
    const button = container?.querySelector('#scan-camera-button');
    if (button) {
      button.disabled = false;
      button.textContent = 'Start camera';
    }
  }

  function renderProduct(product, code) {
    const result = container.querySelector('#scan-product-result');
    const status = stockStatus(product);
    result.innerHTML = `
      <div class="scan-result-heading">
        <span class="scan-result-icon" aria-hidden="true">✓</span>
        <div><p class="scan-result-kicker">PRODUCT FOUND</p><h2>${options.esc(product.name)}</h2></div>
      </div>
      <div class="scan-result-code"><span>Scanned / searched code</span><strong>${options.esc(code)}</strong></div>
      <div class="scan-result-grid">
        <div><span>Current quantity</span><strong>${number.format(product.quantity)}</strong></div>
        <div><span>Reorder level</span><strong>${number.format(product.reorder_level)}</strong></div>
        <div><span>Unit price</span><strong>${money.format(Number(product.unit_price) || 0)}</strong></div>
        <div><span>SKU</span><strong>${options.esc(product.sku || '—')}</strong></div>
      </div>
      <span class="product-status ${status.className}">${status.text}</span>
      <div class="scan-result-actions">
        <a class="button button-stock-in" href="#/stock-in?product_id=${encodeURIComponent(product.product_id)}">↙ Stock in</a>
        <a class="button button-stock-out" href="#/stock-out?product_id=${encodeURIComponent(product.product_id)}">↗ Stock out</a>
        <a class="button button-outline" href="#/products">View products</a>
      </div>
    `;
    result.hidden = false;
  }

  async function lookupCode(code) {
    const normalized = code.trim();
    const input = container.querySelector('#scan-code-input');
    const result = container.querySelector('#scan-product-result');
    const error = container.querySelector('#scan-lookup-error');
    const submit = container.querySelector('#scan-lookup-button');
    if (!normalized) {
      input.focus();
      error.textContent = 'Enter or scan a barcode or SKU.';
      error.hidden = false;
      return;
    }

    error.hidden = true;
    result.hidden = true;
    submit.disabled = true;
    submit.textContent = 'Looking up…';
    try {
      const response = await options.api(`/api/products/barcode/${encodeURIComponent(normalized)}`);
      if (!container.isConnected) return;
      renderProduct(response.product, normalized);
      setCameraStatus(`Found ${response.product.name}.`);
    } catch (requestError) {
      if (!container.isConnected) return;
      error.textContent = requestError.message;
      error.hidden = false;
      setCameraStatus('No matching product was found.', 'scan-camera-status-error');
      input.focus();
      input.select();
    } finally {
      if (submit.isConnected) {
        submit.disabled = false;
        submit.textContent = 'Find product';
      }
    }
  }

  function handleCameraError(error) {
    stopCamera();
    const message = error?.name === 'NotAllowedError'
      ? 'Camera access was denied. Allow camera permission in your browser, or enter the code below.'
      : error?.name === 'NotFoundError'
        ? 'No camera was found on this device. Enter the product code below instead.'
        : error?.name === 'NotReadableError'
          ? 'The camera is already in use or unavailable. Close other camera apps and try again.'
          : error?.message || 'The camera could not be started. You can still enter the product code below.';
    setCameraStatus(message, 'scan-camera-status-error');
  }

  async function startCamera() {
    stopCamera();
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraStatus('Camera access is unavailable. Use a secure connection (HTTPS or localhost), or enter the code below.', 'scan-camera-status-error');
      return;
    }
    if (!window.ZXingBrowser?.BrowserMultiFormatReader) {
      setCameraStatus('Camera scanning support could not be loaded. Check your internet connection, or enter the code below.', 'scan-camera-status-error');
      return;
    }

    const button = container.querySelector('#scan-camera-button');
    button.disabled = true;
    button.textContent = 'Starting camera…';
    setCameraStatus('Requesting camera permission…');

    try {
      const currentScan = ++scanId;
      const video = container.querySelector('#scan-camera-video');
      const reader = new window.ZXingBrowser.BrowserMultiFormatReader();
      const controls = await reader.decodeFromConstraints({
        audio: false,
        video: { facingMode: { ideal: 'environment' } },
      }, video, (result, _error, scanner) => {
        if (currentScan !== scanId || !result) return;
        const code = result.getText();
        if (!code) return;
        scanner.stop();
        stopCamera();
        setCameraStatus(`Code detected: ${code}. Looking up product…`);
        container.querySelector('#scan-code-input').value = code;
        lookupCode(code);
      });
      if (currentScan !== scanId) {
        controls.stop();
        return;
      }
      scannerControls = controls;
      container.querySelector('.scan-camera-view').classList.add('scan-camera-active');
      button.disabled = false;
      button.textContent = 'Stop camera';
      setCameraStatus('Camera is ready. Hold a barcode or QR code inside the frame.');
    } catch (error) {
      handleCameraError(error);
    }
  }

  function bindEvents() {
    container.querySelector('#scan-lookup-form').addEventListener('submit', (event) => {
      event.preventDefault();
      lookupCode(container.querySelector('#scan-code-input').value);
    });
    container.querySelector('#scan-camera-button').addEventListener('click', () => {
      if (scannerControls) {
        stopCamera();
        setCameraStatus('Camera stopped.');
      } else {
        startCamera();
      }
    });
  }

  async function render(target, renderOptions) {
    stopCamera();
    const thisRender = ++renderId;
    container = target;
    options = renderOptions;
    container.innerHTML = `
      <div class="page-heading scan-page-heading">
        <div>
          <p class="scan-page-eyebrow">BARCODE &amp; QR LOOKUP</p>
          <h1 class="page-title">Scan a product</h1>
          <p class="page-subtitle">Use your device camera or enter a product barcode or SKU to check stock and start a stock movement.</p>
        </div>
      </div>

      <div class="scan-workspace">
        <section class="scan-camera-card" aria-labelledby="scan-camera-title">
          <div class="scan-section-heading">
            <div><h2 id="scan-camera-title">Use your camera</h2><p>Allow camera access to scan a barcode or QR code.</p></div>
            <span class="scan-camera-icon" aria-hidden="true">⌗</span>
          </div>
          <div class="scan-camera-view">
            <video id="scan-camera-video" autoplay muted playsinline aria-label="Live barcode scanner"></video>
            <div class="scan-camera-placeholder" aria-hidden="true">
              <span class="scan-frame"><i></i><i></i><i></i><i></i></span>
              <span class="scan-placeholder-copy">Camera preview appears here</span>
            </div>
          </div>
          <p id="scan-camera-status" class="scan-camera-status" role="status">Camera is off. Start the camera or enter a code manually.</p>
          <button id="scan-camera-button" class="button button-primary scan-camera-button" type="button">Start camera</button>
          <p class="scan-camera-help">Allow camera access when prompted. On phones, the rear camera is preferred.</p>
        </section>

        <section class="scan-manual-card" aria-labelledby="scan-manual-title">
          <div class="scan-section-heading">
            <div><h2 id="scan-manual-title">Enter a product code</h2><p>Type or use a handheld scanner that enters the code as text.</p></div>
            <span class="scan-manual-icon" aria-hidden="true">⌕</span>
          </div>
          <form id="scan-lookup-form" class="scan-lookup-form" novalidate>
            <label for="scan-code-input">Barcode, QR value, or SKU</label>
            <div class="scan-code-control">
              <input id="scan-code-input" class="form-control" type="search" maxlength="120"
                placeholder="For example, INV00000001" autocomplete="off">
              <button id="scan-lookup-button" class="button button-amber" type="submit">Find product</button>
            </div>
          </form>
          <div id="scan-lookup-error" class="scan-lookup-error" role="alert" hidden></div>
          <div class="scan-privacy-note"><span aria-hidden="true">✓</span><p>The camera runs in your browser. SIMS uses only the scanned text to look up a product.</p></div>
          <article id="scan-product-result" class="scan-product-result" aria-live="polite" hidden></article>
        </section>
      </div>
    `;
    bindEvents();

    const query = new URLSearchParams(window.location.hash.split('?')[1] || '');
    const initialCode = query.get('barcode');
    if (initialCode) {
      container.querySelector('#scan-code-input').value = initialCode;
      await lookupCode(initialCode);
    }
    if (thisRender !== renderId) stopCamera();
  }

  window.addEventListener('hashchange', stopCamera);
  window.addEventListener('pagehide', stopCamera);
  window.SimsScan = { render };
})();
