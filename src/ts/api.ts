const API_URL = import.meta.env.VITE_API_URL || '/api';

let isRefreshing = false;
let refreshPromise: Promise<boolean> | null = null;

const SESSION_TIMEOUT_MS = 30 * 60 * 1000

function checkSession() {
  const lastStr = localStorage.getItem('sessionLastActivity')
  if (!lastStr) return
  const elapsed = Date.now() - parseInt(lastStr)
  if (elapsed > SESSION_TIMEOUT_MS) {
    ['token', 'refreshToken', 'userId', 'organizationId', 'organizations', 'role', 'sessionLastActivity'].forEach(k => localStorage.removeItem(k))
    window.location.href = '/login.html'
    throw new Error('Session expired')
  }
  localStorage.setItem('sessionLastActivity', Date.now().toString())
}

async function refreshTokenIfNeeded(): Promise<boolean> {
  const rt = localStorage.getItem('refreshToken');
  if (!rt) return false;

  if (!isRefreshing) {
    isRefreshing = true;
    refreshPromise = (async () => {
      try {
        const res = await fetch(`${API_URL}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: rt }),
        });
        if (!res.ok) return false;
        const data = await res.json();
        localStorage.setItem('token', data.token);
        localStorage.setItem('refreshToken', data.refreshToken);
        return true;
      } catch {
        return false;
      }
    })();
  }

  const success = await refreshPromise;
  isRefreshing = false;
  refreshPromise = null;
  return success ?? false;
}

function buildHeaders(hasBody: boolean): Record<string, string> {
  const token = localStorage.getItem('token');
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (hasBody) headers['Content-Type'] = 'application/json';
  return headers;
}

async function handleResponse(res: Response, endpoint: string, options: RequestInit): Promise<any> {
  if (res.ok) {
    return options.method === 'DELETE' ? res : res.json();
  }

  if (res.status === 401 && localStorage.getItem('refreshToken')) {
    const refreshed = await refreshTokenIfNeeded();
    if (refreshed) {
      const headers = { ...buildHeaders(!!options.body), ...((options.headers as Record<string, string>) || {}) };
      headers['Authorization'] = `Bearer ${localStorage.getItem('token')}`;
      const retryRes = await fetch(`${API_URL}${endpoint}`, { ...options, headers });
      if (retryRes.ok) {
        return options.method === 'DELETE' ? retryRes : retryRes.json();
      }
    }
    ['token', 'refreshToken', 'userId', 'organizationId', 'organizations', 'role', 'sessionLastActivity'].forEach(k => localStorage.removeItem(k));
    window.location.href = '/login.html';
    throw new Error('Session expired');
  }

  const text = await res.text();
  try {
    const json = JSON.parse(text);
    throw json;
  } catch (e) {
    throw new Error(text || res.statusText);
  }
}

export const api = {
  get: async (endpoint: string) => {
    checkSession()
    const options: RequestInit = { method: 'GET', headers: buildHeaders(false) };
    const res = await fetch(`${API_URL}${endpoint}`, options);
    return handleResponse(res, endpoint, options);
  },
  post: async (endpoint: string, body?: any) => {
    checkSession()
    const options: RequestInit = { method: 'POST', headers: buildHeaders(true), body: body ? JSON.stringify(body) : undefined };
    const res = await fetch(`${API_URL}${endpoint}`, options);
    return handleResponse(res, endpoint, options);
  },
  patch: async (endpoint: string, body?: any) => {
    checkSession()
    const options: RequestInit = { method: 'PATCH', headers: buildHeaders(true), body: body ? JSON.stringify(body) : undefined };
    const res = await fetch(`${API_URL}${endpoint}`, options);
    return handleResponse(res, endpoint, options);
  },
  put: async (endpoint: string, body?: any) => {
    checkSession()
    const options: RequestInit = { method: 'PUT', headers: buildHeaders(true), body: body ? JSON.stringify(body) : undefined };
    const res = await fetch(`${API_URL}${endpoint}`, options);
    return handleResponse(res, endpoint, options);
  },
  delete: async (endpoint: string) => {
    checkSession()
    const options: RequestInit = { method: 'DELETE', headers: buildHeaders(false) };
    const res = await fetch(`${API_URL}${endpoint}`, options);
    return handleResponse(res, endpoint, options);
  },
  getRaw: async (endpoint: string) => {
    checkSession()
    const headers = buildHeaders(false);
    const res = await fetch(`${API_URL}${endpoint}`, { method: 'GET', headers });
    if (!res.ok) {
      const text = await res.text();
      try { throw JSON.parse(text); } catch { throw new Error(text || res.statusText); }
    }
    return res;
  },
};

export const invoices = {
  list: async (orgId: string, status?: string) => {
    const query = status && status !== 'all' ? `?status=${status}` : '';
    return api.get(`/v1/organizations/${orgId}/invoices${query}`);
  },
  get: async (orgId: string, id: string) => {
    return api.get(`/v1/organizations/${orgId}/invoices/${id}`);
  },
  create: async (orgId: string, data: any) => {
    return api.post(`/v1/organizations/${orgId}/invoices`, data);
  },
  getPdf: async (orgId: string, id: string) => {
    return api.get(`/v1/organizations/${orgId}/invoices/${id}/pdf`);
  },
};
