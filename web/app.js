const TOKEN_KEY = 'sims_token';
const USER_KEY = 'sims_user';

const navigationItems = [
  { route: 'dashboard', label: 'Dashboard', icon: '▦' },
  { route: 'products', label: 'Products', icon: '▤' },
  { route: 'scan', label: 'Scan', icon: '⌗' },
  { route: 'stock-in', label: 'Stock in', icon: '↙' },
  { route: 'stock-out', label: 'Stock out', icon: '↗' },
  { route: 'sales', label: 'Sales', icon: '▣' },
  { route: 'labels', label: 'Labels', icon: '▧' },
  { route: 'reports', label: 'Reports', icon: '▥' },
  { route: 'alerts', label: 'Alerts', icon: '♧' },
  { route: 'suppliers', label: 'Suppliers', icon: '♙' },
  { route: 'users', label: 'Users', icon: '♧' },
  { route: 'settings', label: 'Settings', icon: '⚙' },
];

const builtInPermissions = {
  admin: ['dashboard', 'products', 'scan', 'stock-in', 'stock-out', 'sales', 'labels', 'reports', 'alerts', 'suppliers', 'users', 'settings'],
  storekeeper: ['dashboard', 'scan', 'stock-in', 'stock-out', 'labels', 'suppliers'],
  cashier: ['dashboard', 'products', 'scan', 'sales', 'labels', 'alerts', 'settings'],
};

function hasPermission(user, page) {
  if (user?.role === 'admin') return true;
  const permissions = user?.role === 'custom' ? user.permissions : builtInPermissions[user?.role];
  return Array.isArray(permissions) && permissions.includes(page);
}

function displayRole(user) {
  const labels = { admin: 'Administrator', storekeeper: 'Storekeeper', cashier: 'Cashier' };
  return user?.role === 'custom' ? user.role_name || 'Custom role' : labels[user?.role] || user?.role || 'Staff';
}

window.SimsPermissions = { hasPermission, displayRole };

function isValidUser(user) {
  return Boolean(user
    && Number.isInteger(user.user_id)
    && typeof user.name === 'string'
    && typeof user.email === 'string'
    && (['admin', 'storekeeper', 'cashier'].includes(user.role)
      || (user.role === 'custom'
        && Number.isInteger(user.custom_role_id)
        && typeof user.role_name === 'string'
        && Array.isArray(user.permissions))));
}

const pageDescriptions = {
  dashboard: ['Your store at a glance', 'Stock activity and store totals for your store.'],
  products: ['Products', 'Search, scan, and manage the products in your store.'],
  scan: ['Scan products', 'Scan a product code to look it up and choose a stock action.'],
  'stock-in': ['Stock in', 'Record new stock arriving at your store.'],
  'stock-out': ['Stock out', 'Record stock leaving your store.'],
  sales: ['Sales', 'Build a sale and keep the stock balance up to date.'],
  labels: ['Print labels', 'Prepare product barcode and QR labels for printing.'],
  reports: ['Reports', 'Review stock, low-stock, transaction, and sales reports.'],
  alerts: ['Alerts', 'Review products that need your attention.'],
  suppliers: ['Suppliers', 'Keep your supplier contact details up to date.'],
  users: ['User management', 'Manage team accounts and their access to SIMS.'],
  settings: ['Settings', 'Manage your account and preferences.'],
};

const elements = {
  loginView: document.querySelector('#login-view'),
  appView: document.querySelector('#app-view'),
  loginForm: document.querySelector('#login-form'),
  loginMessage: document.querySelector('#login-message'),
  email: document.querySelector('#email'),
  password: document.querySelector('#password'),
  passwordToggle: document.querySelector('#password-toggle'),
  signInButton: document.querySelector('#sign-in-button'),
  navigation: document.querySelector('#main-navigation'),
  pageContent: document.querySelector('#page-content'),
  currentPage: document.querySelector('#current-page'),
  userName: document.querySelector('#user-name'),
  userRole: document.querySelector('#user-role'),
  userAvatar: document.querySelector('#user-avatar'),
  userMenuButton: document.querySelector('#user-menu-button'),
  userMenuPopover: document.querySelector('#user-menu-popover'),
  menuButton: document.querySelector('#menu-button'),
  sidebar: document.querySelector('#sidebar'),
  mobileBackdrop: document.querySelector('#mobile-backdrop'),
  globalSearchForm: document.querySelector('#global-search-form'),
  globalSearch: document.querySelector('#global-search'),
  alertsButton: document.querySelector('#alerts-button'),
  alertCount: document.querySelector('#alert-count'),
  toastRegion: document.querySelector('#toast-region'),
};

let currentUser = null;
let alertRefreshTimer = null;

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function toast(message, type = 'success') {
  const notice = document.createElement('div');
  notice.className = `toast-message${type === 'error' ? ' error' : ''}`;
  notice.setAttribute('role', type === 'error' ? 'alert' : 'status');
  notice.textContent = message;
  elements.toastRegion.append(notice);
  window.setTimeout(() => notice.remove(), 4000);
}

function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  currentUser = null;
  if (alertRefreshTimer) {
    window.clearInterval(alertRefreshTimer);
    alertRefreshTimer = null;
  }
}

function showLogin() {
  elements.appView.hidden = true;
  elements.loginView.hidden = false;
  elements.password.value = '';
  elements.email.focus();
}

function showApp() {
  elements.loginView.hidden = true;
  elements.appView.hidden = false;
  updateUserDetails();
  renderNavigation();
  renderRoute();
  refreshAlertCount();
  if (alertRefreshTimer) window.clearInterval(alertRefreshTimer);
  alertRefreshTimer = window.setInterval(refreshAlertCount, 60_000);
}

function updateUserDetails() {
  const name = currentUser?.name || 'Team member';
  elements.userName.textContent = name;
  elements.userRole.textContent = displayRole(currentUser);
  elements.userAvatar.textContent = name.trim().charAt(0).toUpperCase() || 'U';
  elements.alertsButton.hidden = !hasPermission(currentUser, 'alerts');
  elements.globalSearchForm.hidden = !hasPermission(currentUser, 'products');
  if (elements.settingsButton) elements.settingsButton.hidden = !hasPermission(currentUser, 'settings');
}

function visibleNavigation() {
  return navigationItems.filter((item) => hasPermission(currentUser, item.route));
}

function renderNavigation() {
  elements.navigation.innerHTML = visibleNavigation().map((item) => `
    <a class="nav-link" href="#/${esc(item.route)}" data-route="${esc(item.route)}">
      <span class="nav-icon" aria-hidden="true">${esc(item.icon)}</span>
      <span>${esc(item.label)}</span>
    </a>
  `).join('');
}

function activeRoute() {
  const route = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return visibleNavigation().some((item) => item.route === route)
    ? route
    : visibleNavigation()[0]?.route || 'settings';
}

function closeMobileNavigation() {
  elements.sidebar.classList.remove('open');
  elements.mobileBackdrop.hidden = true;
  elements.menuButton.setAttribute('aria-expanded', 'false');
  elements.menuButton.setAttribute('aria-label', 'Open navigation');
}

function renderRoute() {
  if (!currentUser) return;
  const route = activeRoute();
  const page = pageDescriptions[route] || pageDescriptions.dashboard;
  const activeItem = navigationItems.find((item) => item.route === route);

  elements.currentPage.textContent = activeItem?.label || 'Dashboard';
  elements.navigation.querySelectorAll('.nav-link').forEach((link) => {
    const active = link.dataset.route === route;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });

  closeMobileNavigation();
  if (route === 'products' && window.SimsProducts) {
    window.SimsProducts.render(elements.pageContent, {
      api,
      esc,
      toast,
      user: currentUser,
    });
    return;
  }
  if ((route === 'stock-in' || route === 'stock-out') && window.SimsStockMovements) {
    window.SimsStockMovements.render(elements.pageContent, {
      api,
      esc,
      toast,
      user: currentUser,
      type: route === 'stock-in' ? 'IN' : 'OUT',
    });
    return;
  }
  if (route === 'scan' && window.SimsScan) {
    window.SimsScan.render(elements.pageContent, {
      api,
      esc,
      toast,
      user: currentUser,
    });
    return;
  }
  if (route === 'sales' && window.SimsSales) {
    window.SimsSales.render(elements.pageContent, {
      api,
      esc,
      toast,
      user: currentUser,
    });
    return;
  }
  if (route === 'alerts' && window.SimsAlerts) {
    window.SimsAlerts.render(elements.pageContent, {
      api,
      esc,
      toast,
      user: currentUser,
    });
    return;
  }
  if (route === 'reports' && window.SimsReports) {
    window.SimsReports.render(elements.pageContent, {
      api,
      esc,
      toast,
      user: currentUser,
    });
    return;
  }
  if (route === 'labels' && window.SimsLabels) {
    window.SimsLabels.render(elements.pageContent, {
      api,
      esc,
      toast,
      user: currentUser,
    });
    return;
  }
  if (route === 'users' && window.SimsUsers) {
    window.SimsUsers.render(elements.pageContent, {
      api,
      esc,
      toast,
      user: currentUser,
    });
    return;
  }
  if (route === 'suppliers' && window.SimsSuppliers) {
    window.SimsSuppliers.render(elements.pageContent, {
      api,
      esc,
      toast,
      user: currentUser,
    });
    return;
  }
  if (route === 'settings' && window.SimsSettings) {
    window.SimsSettings.render(elements.pageContent, {
      api,
      esc,
      toast,
      user: currentUser,
    });
    return;
  }
  if (route === 'dashboard') {
    window.SimsDashboard.render(elements.pageContent, {
      api,
      esc,
      toast,
      user: currentUser,
    });
    return;
  }

  elements.pageContent.innerHTML = `
    <div class="page-heading">
      <div>
        <h1 class="page-title">${esc(page[0])}</h1>
        <p class="page-subtitle">${esc(page[1])}</p>
      </div>
    </div>
    <section class="coming-card" aria-labelledby="coming-title">
      <span class="coming-icon" aria-hidden="true">${esc(activeItem?.icon || '▦')}</span>
      <h2 id="coming-title">${esc(page[0])} workspace</h2>
      <p>This page is ready for the next build step. Your signed-in session and role-based navigation are working.</p>
      <span class="coming-hint"><span aria-hidden="true">✦</span> More inventory tools are coming next</span>
    </section>
  `;
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response;
  try {
    response = await fetch(path, { ...options, headers });
  } catch {
    throw new Error('Cannot reach the server. Check that SIMS is running.');
  }

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json()
    : await response.text();

  if (response.status === 401 && token) {
    clearSession();
    showLogin();
    toast('Your session has expired. Please sign in again.', 'error');
  }
  if (!response.ok) {
    throw new Error(typeof data === 'object' && data?.error
      ? data.error
      : 'The request could not be completed.');
  }
  return data;
}

async function refreshAlertCount() {
  if (!currentUser || !hasPermission(currentUser, 'alerts')) return;
  try {
    const result = await api('/api/alerts?status=new');
    const count = Array.isArray(result.alerts) ? result.alerts.length : 0;
    elements.alertCount.textContent = count > 99 ? '99+' : String(count);
    elements.alertCount.hidden = count === 0;
    elements.alertsButton.setAttribute(
      'aria-label',
      count ? `View alerts, ${count} new` : 'View alerts',
    );
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function signIn(event) {
  event.preventDefault();
  elements.loginMessage.hidden = true;

  const email = elements.email.value.trim();
  const password = elements.password.value;
  if (!email || !elements.email.validity.valid || !password) {
    elements.loginMessage.textContent = 'Enter a valid email address and password.';
    elements.loginMessage.hidden = false;
    return;
  }

  elements.signInButton.disabled = true;
  elements.signInButton.textContent = 'Signing in…';
  try {
    const result = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (!result.token || !isValidUser(result.user)) {
      throw new Error('The server returned an invalid sign-in response.');
    }

    localStorage.setItem(TOKEN_KEY, result.token);
    localStorage.setItem(USER_KEY, JSON.stringify(result.user));
    currentUser = result.user;
    if (!window.location.hash) window.location.hash = '#/dashboard';
    showApp();
  } catch (error) {
    elements.loginMessage.textContent = error.message.includes('401')
      ? 'Wrong email or password.'
      : error.message;
    if (error.message === 'Email or password is incorrect.') {
      elements.loginMessage.textContent = 'Wrong email or password.';
    }
    elements.loginMessage.hidden = false;
  } finally {
    elements.signInButton.disabled = false;
    elements.signInButton.textContent = 'Sign in';
  }
}

async function restoreSession() {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) {
    showLogin();
    return;
  }

  try {
    const result = await api('/api/auth/me');
    if (!isValidUser(result.user)) {
      throw new Error('The server returned an invalid account.');
    }
    currentUser = result.user;
    localStorage.setItem(USER_KEY, JSON.stringify(result.user));
    showApp();
  } catch (error) {
    clearSession();
    showLogin();
    if (!error.message.includes('expired') && !error.message.includes('invalid')) {
      toast(error.message, 'error');
    }
  }
}

elements.loginForm.addEventListener('submit', signIn);

elements.passwordToggle.addEventListener('click', () => {
  const showPassword = elements.password.type === 'password';
  elements.password.type = showPassword ? 'text' : 'password';
  elements.passwordToggle.textContent = showPassword ? 'Hide' : 'Show';
  elements.passwordToggle.setAttribute('aria-label', showPassword ? 'Hide password' : 'Show password');
  elements.passwordToggle.setAttribute('aria-pressed', String(showPassword));
});

elements.globalSearchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!currentUser) return;
  const query = elements.globalSearch.value.trim();
  window.location.hash = `#/products${query ? `?search=${encodeURIComponent(query)}` : ''}`;
});

elements.alertsButton.addEventListener('click', () => {
  window.location.hash = '#/alerts';
});

elements.settingsButton = document.querySelector('#settings-button');
elements.settingsButton.addEventListener('click', () => {
  elements.userMenuPopover.hidden = true;
  elements.userMenuButton.setAttribute('aria-expanded', 'false');
  window.location.hash = '#/settings';
});

elements.signOutButton = document.querySelector('#sign-out-button');
elements.signOutButton.addEventListener('click', () => {
  clearSession();
  elements.userMenuPopover.hidden = true;
  showLogin();
  toast('You have signed out.');
});

elements.userMenuButton.addEventListener('click', () => {
  const isOpen = elements.userMenuPopover.hidden;
  elements.userMenuPopover.hidden = !isOpen;
  elements.userMenuButton.setAttribute('aria-expanded', String(isOpen));
});

elements.menuButton.addEventListener('click', () => {
  const isOpen = elements.sidebar.classList.toggle('open');
  elements.mobileBackdrop.hidden = !isOpen;
  elements.menuButton.setAttribute('aria-expanded', String(isOpen));
  elements.menuButton.setAttribute('aria-label', isOpen ? 'Close navigation' : 'Open navigation');
});

elements.mobileBackdrop.addEventListener('click', closeMobileNavigation);
window.addEventListener('hashchange', renderRoute);
document.addEventListener('click', (event) => {
  if (!event.target.closest('.user-menu')) {
    elements.userMenuPopover.hidden = true;
    elements.userMenuButton.setAttribute('aria-expanded', 'false');
  }
});

restoreSession();
