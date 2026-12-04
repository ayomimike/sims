const VALID_ROLES = ['admin', 'storekeeper', 'cashier', 'custom'];

export function normalizeApiBaseUrl(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('Enter a valid server address, such as http://10.0.2.2:4000.');
  }

  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Use an HTTP or HTTPS server address without login details.');
  }

  const path = url.pathname.replace(/\/+$/, '');
  const apiPath = !path || path === '/'
    ? '/api'
    : path.endsWith('/api')
      ? path
      : `${path}/api`;
  return `${url.origin}${apiPath}`;
}

export function isValidUser(user) {
  return Boolean(
    user
      && Number.isInteger(user.user_id)
      && typeof user.name === 'string'
      && typeof user.email === 'string'
      && VALID_ROLES.includes(user.role)
      && (user.role !== 'custom'
        || (typeof user.role_name === 'string'
          && Number.isInteger(user.custom_role_id)
          && Array.isArray(user.permissions))),
  );
}

export async function apiRequest(baseUrl, path, {
  token,
  method = 'GET',
  body,
  responseType = 'json',
} = {}) {
  const headers = {};
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined && !isFormData) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(`${normalizeApiBaseUrl(baseUrl)}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
    });
  } catch {
    throw new Error('Cannot reach the SIMS server. Check the address and your network connection.');
  }

  let responseBody;
  try {
    responseBody = await response.text();
  } catch {
    throw new Error('The SIMS server response could not be read.');
  }

  let data;
  if (responseType === 'text' && response.ok) return responseBody;
  try {
    data = responseBody ? JSON.parse(responseBody) : {};
  } catch {
    if (response.ok) throw new Error('The SIMS server returned an unreadable response.');
    data = {};
  }

  if (!response.ok) {
    const error = new Error(
      typeof data.error === 'string' ? data.error : 'The request could not be completed.',
    );
    error.status = response.status;
    throw error;
  }
  return data;
}
