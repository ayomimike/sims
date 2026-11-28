(() => {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = 'reports.css';
  document.head.append(stylesheet);

  let renderId = 0;
  let activeReport = 'stock';
  let reportData = { rows: [], totals: {} };
  let reportOptions;
  let dateFilters = { from: '', to: '' };
  let searchTerm = '';

  const number = new Intl.NumberFormat('en-NG');
  const money = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 2,
  });

  const reportTypes = [
    { id: 'stock', label: 'Stock overview', description: 'Current quantities and total inventory value.' },
    { id: 'low-stock', label: 'Low stock', description: 'Products at or below their reorder level.' },
    { id: 'transactions', label: 'Stock movements', description: 'A dated history of stock in, out, and adjustments.' },
    { id: 'sales', label: 'Sales', description: 'Completed sales and their totals for a selected period.' },
  ];

  function localDate(value) {
    const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
    const date = new Date(normalized);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';
    return new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  function currentType() {
    const selected = reportTypes.find((report) => report.id === activeReport);
    return selected || reportTypes[0];
  }

  function queryString() {
    const params = new URLSearchParams();
    if (activeReport === 'transactions' || activeReport === 'sales') {
      if (dateFilters.from) params.set('from', dateFilters.from);
      if (dateFilters.to) params.set('to', dateFilters.to);
    }
    return params.toString();
  }

  function visibleRows() {
    const query = searchTerm.trim().toLocaleLowerCase();
    if (!query) return reportData.rows;
    return reportData.rows.filter((row) => Object.values(row)
      .some((value) => String(value ?? '').toLocaleLowerCase().includes(query)));
  }

  function tableColumns() {
    const columns = {
      stock: [
        ['name', 'Product'],
        ['sku', 'SKU'],
        ['barcode_value', 'Barcode / QR'],
        ['category', 'Category'],
        ['quantity', 'Quantity'],
        ['reorder_level', 'Reorder level'],
        ['unit_price', 'Unit price'],
        ['stock_value', 'Stock value'],
      ],
      'low-stock': [
        ['name', 'Product'],
        ['sku', 'SKU'],
        ['barcode_value', 'Barcode / QR'],
        ['quantity', 'Current quantity'],
        ['reorder_level', 'Reorder level'],
        ['status', 'Status'],
      ],
      transactions: [
        ['created_at', 'Date and time'],
        ['product_name', 'Product'],
        ['barcode_value', 'Barcode / QR'],
        ['type', 'Movement'],
        ['quantity', 'Quantity changed'],
        ['balance_after', 'New balance'],
        ['user_name', 'Recorded by'],
        ['note', 'Note'],
      ],
      sales: [
        ['sale_id', 'Sale'],
        ['created_at', 'Date and time'],
        ['user_name', 'Sold by'],
        ['item_count', 'Line items'],
        ['total', 'Total'],
      ],
    };
    return columns[activeReport];
  }

  function formatCell(row, field) {
    const value = row[field];
    if (field === 'status') {
      const quantity = Number(row.quantity);
      return quantity === 0 ? 'Out of stock' : 'Low stock';
    }
    if (value === null || value === undefined || value === '') return '—';
    if (field === 'created_at') return localDate(String(value));
    if (field === 'unit_price' || field === 'stock_value' || field === 'total') {
      return money.format(Number(value) || 0);
    }
    if (['quantity', 'reorder_level', 'balance_after', 'item_count'].includes(field)) {
      return number.format(Number(value) || 0);
    }
    if (field === 'type') {
      return value === 'IN' ? 'Stock in' : value === 'OUT' ? 'Stock out' : 'Adjustment';
    }
    return String(value);
  }

  function summaryMarkup() {
    const rowCount = reportData.rows.length;
    if (activeReport === 'stock') {
      const inventoryValue = Number(reportData.totals.stock_value) || 0;
      const units = reportData.rows.reduce((total, row) => total + Number(row.quantity || 0), 0);
      return `
        <article class="report-summary-card"><span class="report-summary-icon stock-value-icon" aria-hidden="true">₦</span><div><small>Total stock value</small><strong>${money.format(inventoryValue)}</strong><span>Current value at unit prices</span></div></article>
        <article class="report-summary-card"><span class="report-summary-icon stock-items-icon" aria-hidden="true">▤</span><div><small>Active products</small><strong>${number.format(rowCount)}</strong><span>Products in the stock report</span></div></article>
        <article class="report-summary-card"><span class="report-summary-icon stock-units-icon" aria-hidden="true">▦</span><div><small>Total units on hand</small><strong>${number.format(units)}</strong><span>Across active products</span></div></article>
      `;
    }
    if (activeReport === 'low-stock') {
      const outOfStock = reportData.rows.filter((row) => Number(row.quantity) === 0).length;
      return `
        <article class="report-summary-card"><span class="report-summary-icon stock-alert-icon" aria-hidden="true">!</span><div><small>Products needing attention</small><strong>${number.format(rowCount)}</strong><span>At or below reorder level</span></div></article>
        <article class="report-summary-card"><span class="report-summary-icon stock-zero-icon" aria-hidden="true">0</span><div><small>Out of stock</small><strong>${number.format(outOfStock)}</strong><span>Current quantity is zero</span></div></article>
      `;
    }
    if (activeReport === 'transactions') {
      const stockIn = reportData.rows.filter((row) => row.type === 'IN').reduce((total, row) => total + Number(row.quantity), 0);
      const stockOut = reportData.rows.filter((row) => row.type === 'OUT').reduce((total, row) => total + Number(row.quantity), 0);
      return `
        <article class="report-summary-card"><span class="report-summary-icon stock-items-icon" aria-hidden="true">↙</span><div><small>Recorded movements</small><strong>${number.format(rowCount)}</strong><span>All movement types</span></div></article>
        <article class="report-summary-card"><span class="report-summary-icon stock-units-icon" aria-hidden="true">＋</span><div><small>Units received</small><strong>${number.format(stockIn)}</strong><span>Stock-in quantities</span></div></article>
        <article class="report-summary-card"><span class="report-summary-icon stock-alert-icon" aria-hidden="true">−</span><div><small>Units moved out</small><strong>${number.format(stockOut)}</strong><span>Stock-out quantities</span></div></article>
      `;
    }
    return `
      <article class="report-summary-card"><span class="report-summary-icon stock-value-icon" aria-hidden="true">₦</span><div><small>Total sales</small><strong>${money.format(Number(reportData.totals.sales_total) || 0)}</strong><span>For the selected period</span></div></article>
      <article class="report-summary-card"><span class="report-summary-icon stock-items-icon" aria-hidden="true">▣</span><div><small>Completed sales</small><strong>${number.format(rowCount)}</strong><span>Sales receipts recorded</span></div></article>
      <article class="report-summary-card"><span class="report-summary-icon stock-units-icon" aria-hidden="true">↗</span><div><small>Average sale</small><strong>${money.format(rowCount ? (Number(reportData.totals.sales_total) || 0) / rowCount : 0)}</strong><span>Average value per sale</span></div></article>
    `;
  }

  function renderTable() {
    const tbody = document.querySelector('#reports-table-body');
    const countLabel = document.querySelector('#reports-row-count');
    if (!tbody || !countLabel) return;
    const rows = visibleRows();
    const columns = tableColumns();
    countLabel.textContent = `${number.format(rows.length)} ${rows.length === 1 ? 'row' : 'rows'}`;

    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="${columns.length}"><div class="reports-empty-table">${searchTerm
        ? 'No rows match your search.'
        : 'No records are available for this report and date range.'}</div></td></tr>`;
      return;
    }

    tbody.innerHTML = rows.map((row) => `
      <tr>
        ${columns.map(([field]) => `<td>${reportOptions.esc(formatCell(row, field))}</td>`).join('')}
      </tr>
    `).join('');
  }

  function updateReportChrome() {
    const selected = currentType();
    const subtitle = document.querySelector('#reports-description');
    const heading = document.querySelector('#report-heading');
    const period = document.querySelector('.report-date-filters');
    const tabs = document.querySelector('#report-tabs');
    const search = document.querySelector('#report-search');
    const exportButton = document.querySelector('#export-report-button');
    if (!subtitle || !heading || !period || !tabs || !search || !exportButton) return;

    heading.textContent = selected.label;
    subtitle.textContent = selected.description;
    period.hidden = activeReport !== 'transactions' && activeReport !== 'sales';
    search.value = searchTerm;
    const tableHeading = document.querySelector('.reports-table thead tr');
    tableHeading.innerHTML = tableColumns()
      .map(([, label]) => `<th>${reportOptions.esc(label)}</th>`)
      .join('');
    document.querySelector('.reports-table-toolbar')?.setAttribute('aria-label', `${selected.label} report controls`);
    exportButton.setAttribute('aria-label', `Export ${selected.label} as CSV`);
    document.querySelector('#reports-table-panel')?.setAttribute('aria-labelledby', `${activeReport}-report-tab`);
    tabs.querySelectorAll('[data-report]').forEach((tab) => {
      const active = tab.dataset.report === activeReport;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    });
  }

  async function exportReport(button) {
    const params = new URLSearchParams(queryString());
    params.set('format', 'csv');
    button.setAttribute('aria-disabled', 'true');
    button.classList.add('reports-exporting');
    try {
      const csv = await reportOptions.api(
        `/api/reports/${encodeURIComponent(activeReport)}?${params.toString()}`,
      );
      const file = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(file);
      const download = document.createElement('a');
      download.href = url;
      download.download = `${activeReport}-report.csv`;
      document.body.append(download);
      download.click();
      download.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      reportOptions.toast(`${currentType().label} CSV downloaded.`);
    } catch (error) {
      reportOptions.toast(error.message, 'error');
    } finally {
      button.removeAttribute('aria-disabled');
      button.classList.remove('reports-exporting');
    }
  }

  async function loadReport(thisRender = renderId) {
    const tbody = document.querySelector('#reports-table-body');
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="${tableColumns().length}"><div class="reports-empty-table">Loading ${reportOptions.esc(currentType().label.toLowerCase())}…</div></td></tr>`;
    try {
      const query = queryString();
      const result = await reportOptions.api(`/api/reports/${encodeURIComponent(activeReport)}${query ? `?${query}` : ''}`);
      if (thisRender !== renderId || !document.querySelector('#reports-table-body')) return;
      reportData = {
        rows: Array.isArray(result.rows) ? result.rows : [],
        totals: result.totals || {},
      };
      document.querySelector('#reports-summary').innerHTML = summaryMarkup();
      renderTable();
    } catch (error) {
      if (thisRender !== renderId || !document.querySelector('#reports-table-body')) return;
      tbody.innerHTML = `<tr><td colspan="${tableColumns().length}"><div class="reports-error" role="alert">${reportOptions.esc(error.message)} <button id="retry-report" class="button button-outline" type="button">Try again</button></div></td></tr>`;
      document.querySelector('#retry-report').addEventListener('click', () => loadReport(thisRender));
      document.querySelector('#reports-row-count').textContent = 'Unavailable';
      document.querySelector('#reports-summary').innerHTML = '';
    }
  }

  function bindEvents(root, thisRender) {
    root.querySelector('#report-tabs').addEventListener('click', (event) => {
      const tab = event.target.closest('[data-report]');
      if (!tab || tab.dataset.report === activeReport) return;
      activeReport = tab.dataset.report;
      searchTerm = '';
      updateReportChrome();
      loadReport(thisRender);
    });

    root.querySelector('#report-date-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const from = root.querySelector('#report-from').value;
      const to = root.querySelector('#report-to').value;
      const error = root.querySelector('#report-filter-error');
      error.hidden = true;
      if (from && to && from > to) {
        error.textContent = 'The start date must be on or before the end date.';
        error.hidden = false;
        return;
      }
      dateFilters = { from, to };
      loadReport(thisRender);
    });

    root.querySelector('#clear-report-dates').addEventListener('click', () => {
      dateFilters = { from: '', to: '' };
      root.querySelector('#report-from').value = '';
      root.querySelector('#report-to').value = '';
      root.querySelector('#report-filter-error').hidden = true;
      loadReport(thisRender);
    });

    root.querySelector('#report-search').addEventListener('input', (event) => {
      searchTerm = event.currentTarget.value;
      renderTable();
    });

    root.querySelector('#refresh-report-button').addEventListener('click', () => loadReport(thisRender));
    root.querySelector('#export-report-button').addEventListener('click', (event) => {
      event.preventDefault();
      exportReport(event.currentTarget);
    });
  }

  async function render(container, options) {
    const thisRender = ++renderId;
    reportOptions = options;
    activeReport = 'stock';
    reportData = { rows: [], totals: {} };
    dateFilters = { from: '', to: '' };
    searchTerm = '';

    container.innerHTML = `
      <div class="page-heading reports-page-heading">
        <div>
          <p class="reports-eyebrow">STORE PERFORMANCE</p>
          <h1 class="page-title">Reports</h1>
          <p class="page-subtitle">Review your current inventory, stock movements, and sales.</p>
        </div>
        <a id="export-report-button" class="button button-primary reports-export-button" href="#">
          <span aria-hidden="true">⇩</span> Export CSV
        </a>
      </div>

      <nav id="report-tabs" class="report-tabs" role="tablist" aria-label="Report type">
        ${reportTypes.map((report) => `
          <button class="report-tab${report.id === activeReport ? ' active' : ''}" type="button"
            id="${report.id}-report-tab" role="tab" aria-selected="${report.id === activeReport}" data-report="${report.id}">
            <strong>${reportOptions.esc(report.label)}</strong><small>${reportOptions.esc(report.description)}</small>
          </button>
        `).join('')}
      </nav>

      <section id="reports-summary" class="reports-summary" aria-label="Report summary"></section>

      <section class="reports-table-card" aria-labelledby="report-heading">
        <div class="reports-card-heading">
          <div><h2 id="report-heading">Stock overview</h2><p id="reports-description">Current quantities and total inventory value.</p></div>
          <button id="refresh-report-button" class="button button-outline reports-refresh-button" type="button"><span aria-hidden="true">↻</span> Refresh</button>
        </div>

        <form id="report-date-form" class="report-date-filters" hidden>
          <label>From<input id="report-from" class="form-control" type="date"></label>
          <label>To<input id="report-to" class="form-control" type="date"></label>
          <button class="button button-outline" type="submit">Apply dates</button>
          <button id="clear-report-dates" class="report-clear-dates" type="button">Clear</button>
          <span id="report-filter-error" class="report-filter-error" role="alert" hidden></span>
        </form>

        <div class="reports-table-toolbar">
          <label class="reports-search"><span aria-hidden="true">⌕</span><input id="report-search" class="form-control" type="search" placeholder="Search this report..." aria-label="Search report rows"></label>
          <span id="reports-row-count" class="reports-row-count">Loading…</span>
        </div>
        <div id="reports-table-panel" class="reports-table-wrap" role="tabpanel" aria-labelledby="stock-report-tab">
          <table class="reports-table">
            <thead><tr>${tableColumns().map(([, label]) => `<th>${reportOptions.esc(label)}</th>`).join('')}</tr></thead>
            <tbody id="reports-table-body"></tbody>
          </table>
        </div>
        <p class="reports-table-note">Report data reflects the latest saved records at this store.</p>
      </section>
    `;

    bindEvents(container, thisRender);
    updateReportChrome();
    await loadReport(thisRender);
  }

  window.SimsReports = { render };
})();
