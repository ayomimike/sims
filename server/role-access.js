const ROLE_LABELS = {
  admin: 'Administrator',
  storekeeper: 'Storekeeper',
  cashier: 'Cashier',
};

const BUILT_IN_PERMISSIONS = {
  admin: [
    'dashboard', 'products', 'scan', 'stock-in', 'stock-out', 'sales',
    'labels', 'reports', 'alerts', 'suppliers', 'users', 'settings',
  ],
  storekeeper: [
    'dashboard', 'scan', 'stock-in', 'stock-out', 'labels', 'suppliers',
  ],
  cashier: ['dashboard', 'products', 'scan', 'sales', 'labels', 'alerts', 'settings'],
};

const AVAILABLE_PAGES = BUILT_IN_PERMISSIONS.admin;

function parsePermissions(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function publicUser(user) {
  if (!user) return null;
  if (user.custom_role_id) {
    return {
      user_id: user.user_id,
      name: user.name,
      email: user.email,
      role: 'custom',
      role_name: user.custom_role_name || 'Custom role',
      custom_role_id: user.custom_role_id,
      permissions: parsePermissions(user.custom_role_permissions),
      ...(user.staff_id !== undefined ? { staff_id: user.staff_id } : {}),
      ...(user.phone !== undefined ? { phone: user.phone } : {}),
      ...(user.active !== undefined ? { active: user.active } : {}),
      ...(user.last_login_at !== undefined ? { last_login_at: user.last_login_at } : {}),
      ...(user.created_at !== undefined ? { created_at: user.created_at } : {}),
    };
  }
  return {
    user_id: user.user_id,
    name: user.name,
    email: user.email,
    role: user.role,
    role_name: ROLE_LABELS[user.role] || user.role,
    permissions: BUILT_IN_PERMISSIONS[user.role] || [],
    ...(user.staff_id !== undefined ? { staff_id: user.staff_id } : {}),
    ...(user.phone !== undefined ? { phone: user.phone } : {}),
    ...(user.active !== undefined ? { active: user.active } : {}),
    ...(user.last_login_at !== undefined ? { last_login_at: user.last_login_at } : {}),
    ...(user.created_at !== undefined ? { created_at: user.created_at } : {}),
  };
}

function hasPage(user, page) {
  if (user?.role === 'admin') return true;
  if (user?.role === 'custom') return parsePermissions(user.permissions).includes(page);
  return BUILT_IN_PERMISSIONS[user?.role]?.includes(page) || false;
}

function requiredPagesForRequest(req) {
  const method = req.method.toUpperCase();
  const route = req.originalUrl.split('?')[0].replace(/\/+$/, '') || '/';

  if (route === '/api/dashboard') return ['dashboard'];
  if (route === '/api/categories') return ['products'];
  if (/^\/api\/suppliers(?:\/\d+)?$/.test(route)) return ['suppliers'];
  if (route === '/api/products') {
    return method === 'GET' ? ['products', 'scan', 'labels'] : ['products'];
  }
  if (/^\/api\/products\/barcode\/[^/]+$/.test(route)) return ['products', 'scan'];
  if (/^\/api\/products\/\d+$/.test(route)) return ['products', 'scan', 'labels'];
  if (route === '/api/transactions') {
    if (method === 'GET') return ['stock-in', 'stock-out', 'reports'];
    if (method === 'POST') return [req.body?.type === 'IN' ? 'stock-in' : 'stock-out'];
  }
  if (route === '/api/sales') return ['sales'];
  if (route === '/api/alerts' || /^\/api\/alerts\/\d+\/resolve$/.test(route)) return ['alerts'];
  if (/^\/api\/users(?:\/\d+(?:\/audit)?)?$/.test(route)) return ['users'];
  if (route === '/api/roles') return method === 'GET' ? ['users'] : [];
  if (/^\/api\/reports\//.test(route)) return ['reports'];
  if (route === '/api/auth/change-password') return ['settings'];
  return null;
}

function canAccessRequest(user, req) {
  const pages = requiredPagesForRequest(req);
  if (user?.role === 'admin') return true;
  if (!pages) return user?.role !== 'custom';
  return pages.length > 0 && pages.some((page) => hasPage(user, page));
}

module.exports = {
  AVAILABLE_PAGES,
  BUILT_IN_PERMISSIONS,
  canAccessRequest,
  hasPage,
  parsePermissions,
  publicUser,
  requiredPagesForRequest,
};
