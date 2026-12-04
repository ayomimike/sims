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

const ROLE_LABELS = {
  admin: 'Administrator',
  storekeeper: 'Storekeeper',
  cashier: 'Cashier',
};

export function hasPermission(user, page) {
  if (user?.role === 'admin') return true;
  const permissions = user?.role === 'custom'
    ? user.permissions
    : BUILT_IN_PERMISSIONS[user?.role];
  return Array.isArray(permissions) && permissions.includes(page);
}

export function roleLabel(user) {
  return user?.role === 'custom' ? user.role_name || 'Custom role' : ROLE_LABELS[user?.role] || user?.role || '';
}
