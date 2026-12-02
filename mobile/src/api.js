const VALID_ROLES = ['admin', 'storekeeper', 'cashier'];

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
      && VALID_ROLES.includes(user.role),
  );
}

export const REQUEST_TIMEOUT_MS = 12000;

export async function apiRequest(baseUrl, path, {
  token,
  method = 'GET',
  body,
  signal,
  timeoutMs = REQUEST_TIMEOUT_MS,
} = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const url = `${normalizeApiBaseUrl(baseUrl)}${path}`;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onCallerAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onCallerAbort);
  }

  try {
    let response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      if (timedOut) {
        const error = new Error('The SIMS server is taking too long to answer. Check that it is running and that the address is right.');
        error.code = 'TIMEOUT';
        throw error;
      }
      if (signal?.aborted) {
        const error = new Error('Request cancelled.');
        error.code = 'ABORTED';
        throw error;
      }
      throw new Error('Cannot reach the SIMS server. Check the address and your network connection.');
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(timedOut
        ? 'The SIMS server is taking too long to answer. Check that it is running and that the address is right.'
        : 'The SIMS server returned an unreadable response.');
    }

    if (!response.ok) {
      const error = new Error(
        typeof data?.error === 'string' ? data.error : 'The request could not be completed.',
      );
      error.status = response.status;
      throw error;
    }
    return data;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }
}
