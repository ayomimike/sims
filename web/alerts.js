(() => {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = 'alerts.css';
  document.head.append(stylesheet);

  let renderId = 0;
  let currentStatus = 'new';
  let currentOptions;
  let alerts = [];

  const count = new Intl.NumberFormat('en-NG');

  function formatDate(value) {
    const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
    const date = new Date(normalized);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';
    return new Intl.DateTimeFormat('en-NG', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  }

  function renderAlertCard(alert, canManage) {
    const lowStock = Number(alert.quantity) <= Number(alert.reorder_level);
    return `
      <article class="alert-item ${lowStock ? 'alert-item-active' : 'alert-item-resolved'}">
        <div class="alert-severity-icon" aria-hidden="true">${lowStock ? '!' : '✓'}</div>
        <div class="alert-item-content">
          <div class="alert-item-topline">
            <h2>${currentOptions.esc(alert.product_name)}</h2>
            <span class="alert-state ${alert.status === 'new' ? 'alert-state-new' : 'alert-state-resolved'}">
              ${alert.status === 'new' ? 'Open' : 'Resolved'}
            </span>
          </div>
          <p class="alert-message">${currentOptions.esc(alert.message)}</p>
          <div class="alert-stock-details">
            <span><small>Current stock</small><strong class="${Number(alert.quantity) === 0 ? 'alert-zero-stock' : ''}">${count.format(alert.quantity)}</strong></span>
            <span><small>Reorder level</small><strong>${count.format(alert.reorder_level)}</strong></span>
            <span><small>${alert.status === 'new' ? 'Alert created' : 'Resolved on'}</small><strong>${currentOptions.esc(formatDate(alert.status === 'new' ? alert.created_at : alert.resolved_at || alert.created_at))}</strong></span>
          </div>
        </div>
        <div class="alert-item-actions">
          ${alert.status === 'new' && canManage
            ? `<button class="button button-outline alert-resolve-button" type="button" data-resolve-alert="${currentOptions.esc(alert.alert_id)}">Mark resolved</button>`
            : ''}
          ${alert.status === 'new' && (currentOptions.user?.role === 'admin' || currentOptions.user?.role === 'storekeeper'
            || (currentOptions.user?.role === 'custom' && window.SimsPermissions.hasPermission(currentOptions.user, 'stock-in')))
            ? `<a class="button button-amber alert-restock-button" href="#/stock-in?product_id=${encodeURIComponent(alert.product_id)}">Restock</a>`
            : ''}
          <a class="alert-product-link" href="#/products">View products <span aria-hidden="true">→</span></a>
        </div>
      </article>
    `;
  }

  function renderList() {
    const list = document.querySelector('#alerts-list');
    const countElement = document.querySelector('#alerts-result-count');
    const emptyElement = document.querySelector('#alerts-empty');
    if (!list || !countElement || !emptyElement) return;

    countElement.textContent = `${count.format(alerts.length)} ${alerts.length === 1 ? 'alert' : 'alerts'}`;
    if (!alerts.length) {
      list.innerHTML = '';
      emptyElement.hidden = false;
      emptyElement.innerHTML = currentStatus === 'new'
        ? '<span class="alerts-empty-icon" aria-hidden="true">✓</span><h2>You’re all caught up</h2><p>There are no open stock alerts. New alerts appear when a product reaches its reorder level.</p>'
        : '<span class="alerts-empty-icon alerts-empty-muted" aria-hidden="true">◷</span><h2>No resolved alerts yet</h2><p>Resolved alerts will be kept here for your records.</p>';
      return;
    }

    emptyElement.hidden = true;
    const canManage = currentOptions.user?.role === 'admin' || currentOptions.user?.role === 'storekeeper'
      || (currentOptions.user?.role === 'custom' && window.SimsPermissions.hasPermission(currentOptions.user, 'alerts'));
    list.innerHTML = alerts.map((alert) => renderAlertCard(alert, canManage)).join('');
  }

  async function loadAlerts(thisRender = renderId) {
    const list = document.querySelector('#alerts-list');
    const emptyElement = document.querySelector('#alerts-empty');
    const countElement = document.querySelector('#alerts-result-count');
    if (!list || !emptyElement || !countElement) return;

    list.innerHTML = '<div class="alerts-loading" role="status">Loading alerts…</div>';
    emptyElement.hidden = true;
    countElement.textContent = 'Loading…';
    try {
      const result = await currentOptions.api(`/api/alerts?status=${encodeURIComponent(currentStatus)}`);
      if (thisRender !== renderId || !document.querySelector('#alerts-list')) return;
      alerts = Array.isArray(result.alerts) ? result.alerts : [];
      renderList();
    } catch (error) {
      if (thisRender !== renderId || !document.querySelector('#alerts-list')) return;
      list.innerHTML = `
        <div class="alerts-error" role="alert">
          <div><strong>Could not load alerts</strong><p>${currentOptions.esc(error.message)}</p></div>
          <button class="button button-outline" id="alerts-retry" type="button">Try again</button>
        </div>
      `;
      countElement.textContent = 'Unavailable';
      list.querySelector('#alerts-retry').addEventListener('click', () => loadAlerts(thisRender));
    }
  }

  async function resolveAlert(button) {
    const alertId = button.dataset.resolveAlert;
    button.disabled = true;
    button.textContent = 'Saving…';
    try {
      await currentOptions.api(`/api/alerts/${encodeURIComponent(alertId)}/resolve`, {
        method: 'PATCH',
      });
      currentOptions.toast('Alert marked as resolved. Its history has been kept.');
      await loadAlerts();
    } catch (error) {
      currentOptions.toast(error.message, 'error');
      button.disabled = false;
      button.textContent = 'Mark resolved';
    }
  }

  function bindEvents(root) {
    root.querySelectorAll('[data-alert-status]').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.dataset.alertStatus === currentStatus) return;
        currentStatus = button.dataset.alertStatus;
        root.querySelectorAll('[data-alert-status]').forEach((tab) => {
          const active = tab === button;
          tab.classList.toggle('active', active);
          tab.setAttribute('aria-selected', String(active));
        });
        loadAlerts();
      });
    });

    root.querySelector('#refresh-alerts-button').addEventListener('click', (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      button.classList.add('is-refreshing');
      loadAlerts().finally(() => {
        button.disabled = false;
        button.classList.remove('is-refreshing');
      });
    });

    root.querySelector('#alerts-list').addEventListener('click', (event) => {
      const button = event.target.closest('[data-resolve-alert]');
      if (button) resolveAlert(button);
    });
  }

  async function render(container, options) {
    const thisRender = ++renderId;
    currentOptions = options;
    currentStatus = 'new';
    alerts = [];
    container.innerHTML = `
      <div class="page-heading alerts-page-heading">
        <div>
          <p class="alerts-eyebrow">INVENTORY HEALTH</p>
          <h1 class="page-title">Stock alerts</h1>
          <p class="page-subtitle">Keep track of products at or below their reorder level.</p>
        </div>
        <button id="refresh-alerts-button" class="button button-outline alerts-refresh-button" type="button">
          <span aria-hidden="true">↻</span> Refresh
        </button>
      </div>

      <section class="alerts-summary" aria-label="About stock alerts">
        <span class="alerts-summary-icon" aria-hidden="true">!</span>
        <div><strong>Stay ahead of low stock</strong><p>SIMS creates an alert when available stock reaches the product’s reorder level. Restock movements update the stock balance; you can resolve an alert once you have reviewed it.</p></div>
      </section>

      <section class="alerts-panel" aria-label="Stock alerts">
        <div class="alerts-toolbar">
          <div class="alerts-tabs" role="tablist" aria-label="Alert status">
            <button class="alerts-tab active" id="open-alerts-tab" type="button" role="tab"
              aria-selected="true" data-alert-status="new">Open alerts</button>
            <button class="alerts-tab" id="resolved-alerts-tab" type="button" role="tab"
              aria-selected="false" data-alert-status="resolved">Resolved</button>
          </div>
          <span id="alerts-result-count" class="alerts-result-count">Loading…</span>
        </div>
        <div id="alerts-list" class="alerts-list" role="tabpanel" aria-labelledby="open-alerts-tab"></div>
        <div id="alerts-empty" class="alerts-empty" hidden></div>
      </section>
    `;

    bindEvents(container);
    await loadAlerts(thisRender);
  }

  window.SimsAlerts = { render };
})();
