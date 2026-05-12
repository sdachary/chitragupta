const API_URL = import.meta.env.VITE_API_URL || '/api';

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem('token');
  if (token) return { 'Authorization': `Bearer ${token}` };
  return {};
}

export const api = {
  get: async (endpoint: string) => {
    const res = await fetch(`${API_URL}${endpoint}`, {
      headers: { ...authHeaders() },
    });
    if (!res.ok) {
      const text = await res.text();
      try {
        const json = JSON.parse(text);
        throw json;
      } catch (e) {
        throw new Error(text || res.statusText);
      }
    }
    return res.json();
  },
  post: async (endpoint: string, data: any) => {
    const res = await fetch(`${API_URL}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(),
      },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const text = await res.text();
      try {
        const json = JSON.parse(text);
        throw json;
      } catch (e) {
        throw new Error(text || res.statusText);
      }
    }
    return res.json();
  },
  put: async (endpoint: string, data: any) => {
    const res = await fetch(`${API_URL}${endpoint}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(),
      },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const text = await res.text();
      try {
        const json = JSON.parse(text);
        throw json;
      } catch (e) {
        throw new Error(text || res.statusText);
      }
    }
    return res.json();
  },
  patch: async (endpoint: string, data: any) => {
    const res = await fetch(`${API_URL}${endpoint}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(),
      },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const text = await res.text();
      try {
        const json = JSON.parse(text);
        throw json;
      } catch (e) {
        throw new Error(text || res.statusText);
      }
    }
    return res.json();
  },
  delete: async (endpoint: string) => {
    const res = await fetch(`${API_URL}${endpoint}`, {
      method: 'DELETE',
      headers: { ...authHeaders() },
    });
    if (!res.ok) {
      const text = await res.text();
      try {
        const json = JSON.parse(text);
        throw json;
      } catch (e) {
        throw new Error(text || res.statusText);
      }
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
