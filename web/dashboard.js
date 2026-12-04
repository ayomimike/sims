(() => {
  let renderNumber = 0;
  let movementChart = null;
  let topSellingChart = null;

  const money = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 2,
  });
  const number = new Intl.NumberFormat('en-NG');

  function localDate(value, options = {}) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';
    return new Intl.DateTimeFormat('en-NG', options).format(date);
  }

  function transactionDate(value) {
    // SQLite's datetime('now') values are UTC but have no timezone suffix.
    const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
    return localDate(normalized, { dateStyle: 'medium', timeStyle: 'short' });
  }

  function stockStatus(product) {
    if (Number(product.quantity) === 0) return { label: 'Out of stock', className: 'out' };
    if (Number(product.quantity) <= Number(product.reorder_level)) {
      return { label: 'Low stock', className: 'low' };
    }
    return { label: 'In stock', className: 'in' };
  }

  function destroyCharts() {
    movementChart?.destroy();
    topSellingChart?.destroy();
    movementChart = null;
    topSellingChart = null;
  }

  function renderError(container, error, options) {
    container.innerHTML = `
      <div class="dashboard-error" role="alert">
        <span class="dashboard-error-icon" aria-hidden="true">!</span>
        <div>
          <h2>We couldn’t load the dashboard</h2>
          <p>${options.esc(error.message)}</p>
        </div>
        <button class="button button-outline" id="dashboard-retry" type="button">Try again</button>
      </div>
    `;
    container.querySelector('#dashboard-retry').addEventListener('click', () => {
      render(container, options);
    });
  }

  function renderTransactions(rows, esc) {
    if (!rows.length) {
      return '<div class="dashboard-empty">No stock movements yet. They will appear here when your team records stock.</div>';
    }

    return `
      <div class="dashboard-table-wrap">
        <table class="dashboard-table">
          <thead><tr><th>Product</th><th>Type</th><th>Quantity</th><th>Team member</th><th>Date and time</th></tr></thead>
          <tbody>
            ${rows.map((row) => `
              <tr>
                <td><strong>${esc(row.product_name)}</strong><small>Balance: ${number.format(row.balance_after)}</small></td>
                <td><span class="movement-badge movement-${esc(row.type.toLowerCase())}">${esc(row.type)}</span></td>
                <td>${number.format(row.quantity)}</td>
                <td>${esc(row.user_name)}</td>
                <td>${esc(transactionDate(row.created_at))}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderLowStock(rows, canRestock, esc) {
    if (!rows.length) {
      return '<div class="dashboard-empty dashboard-empty-positive"><span aria-hidden="true">✓</span> Nothing needs restocking right now.</div>';
    }

    return `
      <ul class="low-stock-list">
        ${rows.map((product) => {
          const status = stockStatus(product);
          return `
            <li class="low-stock-item">
              <span class="stock-indicator ${status.className}" aria-hidden="true"></span>
              <span class="low-stock-name">
                <strong>${esc(product.name)}</strong>
                <small>${number.format(product.quantity)} left · reorder at ${number.format(product.reorder_level)}</small>
              </span>
              <span class="stock-status ${status.className}">${status.label}</span>
              ${canRestock
                ? `<a class="button button-outline button-small" href="#/stock-in?product_id=${encodeURIComponent(product.product_id)}">Restock</a>`
                : ''}
            </li>
          `;
        }).join('')}
      </ul>
    `;
  }

  function setChartMessage(id, message) {
    const element = document.getElementById(id);
    if (element) element.textContent = message;
  }

  function drawCharts(data) {
    if (typeof Chart === 'undefined') {
      setChartMessage('movement-chart-message', 'Charts are unavailable. Check your internet connection and refresh.');
      setChartMessage('top-selling-chart-message', 'Charts are unavailable. Check your internet connection and refresh.');
      return;
    }

    const movement = Array.isArray(data.movement) ? data.movement : [];
    movementChart = new Chart(document.getElementById('movement-chart'), {
      type: 'bar',
      data: {
        labels: movement.map((item) => localDate(`${item.day}T12:00:00`, { weekday: 'short' })),
        datasets: [
          {
            label: 'Stock in',
            data: movement.map((item) => Number(item.in_qty) || 0),
            backgroundColor: '#1e8e5a',
            borderRadius: 5,
            maxBarThickness: 22,
          },
          {
            label: 'Stock out',
            data: movement.map((item) => Number(item.out_qty) || 0),
            backgroundColor: '#d98e04',
            borderRadius: 5,
            maxBarThickness: 22,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            align: 'end',
            labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 7, boxHeight: 7, color: '#748093', font: { size: 11 } },
          },
          tooltip: { backgroundColor: '#17233b', padding: 10, cornerRadius: 7 },
        },
        scales: {
          x: { grid: { display: false }, border: { display: false }, ticks: { color: '#8993a2', font: { size: 10 } } },
          y: {
            beginAtZero: true,
            grid: { color: '#edf0f3' },
            border: { display: false, dash: [3, 3] },
            ticks: { precision: 0, color: '#8993a2', font: { size: 10 } },
          },
        },
      },
    });

    const topSelling = Array.isArray(data.top_selling) ? data.top_selling : [];
    if (!topSelling.length) {
      setChartMessage('top-selling-chart-message', 'Sales will appear here after your first completed sale.');
      return;
    }

    topSellingChart = new Chart(document.getElementById('top-selling-chart'), {
      type: 'bar',
      data: {
        labels: topSelling.map((item) => item.name),
        datasets: [{
          label: 'Units sold',
          data: topSelling.map((item) => Number(item.sold) || 0),
          backgroundColor: ['#b8741a', '#d08a2a', '#d99d4e', '#e3b574', '#ebc999'],
          borderRadius: 5,
          maxBarThickness: 24,
        }],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { backgroundColor: '#17233b', padding: 10, cornerRadius: 7 },
        },
        scales: {
          x: {
            beginAtZero: true,
            grid: { color: '#edf0f3' },
            border: { display: false, dash: [3, 3] },
            ticks: { precision: 0, color: '#8993a2', font: { size: 10 } },
          },
          y: {
            grid: { display: false },
            border: { display: false },
            ticks: { color: '#667386', font: { size: 10 }, autoSkip: false },
          },
        },
      },
    });
  }

  async function render(container, options) {
    const thisRender = ++renderNumber;
    destroyCharts();
    container.innerHTML = `
      <div class="dashboard-heading">
        <div>
          <p class="dashboard-date">${localDate(new Date(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</p>
          <h1 class="page-title">Your store at a glance</h1>
          <p class="page-subtitle">A clear view of your products, stock and daily activity.</p>
        </div>
        <button id="dashboard-refresh" class="button button-outline refresh-button" type="button">
          <span aria-hidden="true">↻</span> Refresh
        </button>
      </div>
      <div id="dashboard-status" class="dashboard-status" role="status">Loading your store data…</div>
    `;

    try {
      const data = await options.api('/api/dashboard');
      if (thisRender !== renderNumber) return;
      const totals = data.totals || {};
      const lowStock = Array.isArray(data.low_stock) ? data.low_stock : [];
      const recent = Array.isArray(data.recent) ? data.recent : [];
      const userName = options.user?.name ? `, ${options.esc(options.user.name.split(' ')[0])}` : '';
      const canRestock = window.SimsPermissions.hasPermission(options.user, 'stock-in');

      container.innerHTML = `
        <div class="dashboard-heading">
          <div>
            <p class="dashboard-date">${localDate(new Date(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</p>
            <h1 class="page-title">Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'}${userName}</h1>
            <p class="page-subtitle">Here’s what’s happening in your store today.</p>
          </div>
          <button id="dashboard-refresh" class="button button-outline refresh-button" type="button">
            <span aria-hidden="true">↻</span> Refresh
          </button>
        </div>

        <section class="summary-grid" aria-label="Store summary">
          <article class="summary-card">
            <div class="summary-top"><span class="summary-label">Total products</span><span class="summary-icon products-icon" aria-hidden="true">▤</span></div>
            <strong class="summary-value">${number.format(totals.products || 0)}</strong>
            <span class="summary-note">Active products in your store</span>
          </article>
          <article class="summary-card">
            <div class="summary-top"><span class="summary-label">Stock value</span><span class="summary-icon value-icon" aria-hidden="true">₦</span></div>
            <strong class="summary-value">${money.format(Number(totals.stock_value) || 0)}</strong>
            <span class="summary-note">Based on current unit prices</span>
          </article>
          <a class="summary-card summary-card-link" href="#/alerts">
            <div class="summary-top"><span class="summary-label">Low-stock items</span><span class="summary-icon low-icon" aria-hidden="true">!</span></div>
            <strong class="summary-value">${number.format(totals.low_stock || 0)}</strong>
            <span class="summary-note">Items at or below reorder level <span aria-hidden="true">→</span></span>
          </a>
          <article class="summary-card">
            <div class="summary-top"><span class="summary-label">Today's transactions</span><span class="summary-icon transaction-icon" aria-hidden="true">↗</span></div>
            <strong class="summary-value">${number.format(totals.today_tx || 0)}</strong>
            <span class="summary-note">Stock movements recorded today</span>
          </article>
        </section>

        <section class="chart-grid" aria-label="Inventory charts">
          <article class="dashboard-panel chart-panel">
            <div class="panel-heading">
              <div><h2>Stock movement</h2><p>Stock in and stock out · last 7 days</p></div>
              <span class="panel-period">7 days</span>
            </div>
            <div class="movement-chart-wrap"><canvas id="movement-chart" aria-label="Grouped bar chart of stock in and stock out over the last seven days" role="img"></canvas></div>
            <p id="movement-chart-message" class="chart-message"></p>
          </article>
          <article class="dashboard-panel chart-panel top-selling-panel">
            <div class="panel-heading">
              <div><h2>Top-selling items</h2><p>Products sold the most</p></div>
            </div>
            <div class="top-selling-chart-wrap"><canvas id="top-selling-chart" aria-label="Horizontal bar chart of top-selling products" role="img"></canvas></div>
            <p id="top-selling-chart-message" class="chart-message"></p>
          </article>
        </section>

        <section class="dashboard-panel low-stock-panel">
          <div class="panel-heading">
            <div><h2>Needs attention</h2><p>Products at or below their reorder level</p></div>
            <a class="panel-link" href="#/alerts">View alerts <span aria-hidden="true">→</span></a>
          </div>
          ${renderLowStock(lowStock, canRestock, options.esc)}
        </section>

        <section class="dashboard-panel recent-panel">
          <div class="panel-heading">
            <div><h2>Recent stock activity</h2><p>The latest recorded stock movements</p></div>
            ${window.SimsPermissions.hasPermission(options.user, 'stock-in') ? '<a class="panel-link" href="#/stock-in">Stock activity <span aria-hidden="true">→</span></a>' : ''}
          </div>
          ${renderTransactions(recent, options.esc)}
        </section>
        <p id="dashboard-updated" class="dashboard-updated"></p>
      `;

      drawCharts(data);
      container.querySelector('#dashboard-refresh').addEventListener('click', () => render(container, options));
      const updated = container.querySelector('#dashboard-updated');
      updated.textContent = `Updated ${localDate(new Date(), { hour: 'numeric', minute: '2-digit' })}`;
    } catch (error) {
      if (thisRender !== renderNumber) return;
      renderError(container, error, options);
      options.toast(error.message, 'error');
    }
  }

  window.SimsDashboard = { render };
})();
