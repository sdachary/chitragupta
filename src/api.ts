// Copyright 2026 S Deepak Achary
// Licensed under the Apache License, Version 2.0

const API_URL = import.meta.env.VITE_API_URL || '/api';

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

function buildHeaders(hasBody: boolean): Record<string, string> {
  const headers: Record<string, string> = {}
  if (hasBody) headers['Content-Type'] = 'application/json'
  return headers
}

async function handleResponse<T = unknown>(res: Response, endpoint: string, options: RequestInit): Promise<T> {
  if (res.ok) {
    return (options.method === 'DELETE' ? res : await res.json()) as T
  }

  if (res.status === 401) {
    // Cookie-based auth: session is handled by cookie, just check if we have a valid session
    const auth = await import('./auth')
    const { data: sessionData } = await auth.auth.getSession()
    if (!sessionData?.session?.user) {
      // Session truly expired
      ['token', 'refreshToken', 'userId', 'organizationId', 'organizations', 'role', 'sessionLastActivity'].forEach(k => localStorage.removeItem(k))
      window.location.href = '/login.html'
      throw new Error('Session expired')
    }
    // Session is valid, maybe just retry
    const retryRes = await fetch(`${API_URL}${endpoint}`, { ...options, headers: buildHeaders(!!options.body) })
    if (retryRes.ok) {
      return (options.method === 'DELETE' ? retryRes : await retryRes.json()) as T
    }
  }

  const text = await res.text()
  try {
    const json = JSON.parse(text)
    throw json
  } catch {
    throw new Error(text || res.statusText)
  }
}

export const api = {
  get: async <T = unknown>(endpoint: string): Promise<T> => {
    checkSession()
    const options: RequestInit = { method: 'GET', headers: buildHeaders(false), credentials: 'include' }
    const res = await fetch(`${API_URL}${endpoint}`, options)
    return handleResponse<T>(res, endpoint, options)
  },
  post: async <T = unknown>(endpoint: string, body?: unknown): Promise<T> => {
    checkSession()
    const options: RequestInit = { method: 'POST', headers: buildHeaders(true), credentials: 'include', body: body ? JSON.stringify(body) : undefined }
    const res = await fetch(`${API_URL}${endpoint}`, options)
    return handleResponse<T>(res, endpoint, options)
  },
  patch: async <T = unknown>(endpoint: string, body?: unknown): Promise<T> => {
    checkSession()
    const options: RequestInit = { method: 'PATCH', headers: buildHeaders(true), credentials: 'include', body: body ? JSON.stringify(body) : undefined }
    const res = await fetch(`${API_URL}${endpoint}`, options)
    return handleResponse<T>(res, endpoint, options)
  },
  put: async <T = unknown>(endpoint: string, body?: unknown): Promise<T> => {
    checkSession()
    const options: RequestInit = { method: 'PUT', headers: buildHeaders(true), credentials: 'include', body: body ? JSON.stringify(body) : undefined }
    const res = await fetch(`${API_URL}${endpoint}`, options)
    return handleResponse<T>(res, endpoint, options)
  },
  delete: async (endpoint: string) => {
    checkSession()
    const options: RequestInit = { method: 'DELETE', headers: buildHeaders(false), credentials: 'include' }
    const res = await fetch(`${API_URL}${endpoint}`, options)
    return handleResponse(res, endpoint, options)
  },
  getRaw: async (endpoint: string) => {
    checkSession()
    const headers = buildHeaders(false)
    const res = await fetch(`${API_URL}${endpoint}`, { method: 'GET', headers, credentials: 'include' })
    if (!res.ok) {
      const text = await res.text()
      try { throw JSON.parse(text) } catch { throw new Error(text || res.statusText) }
    }
    return res
  },
}

export const invoices = {
  list: async (orgId: string, status?: string) => {
    const query = status && status !== 'all' ? `?status=${status}` : ''
    return api.get(`/v1/organizations/${orgId}/invoices${query}`)
  },
  get: async (orgId: string, id: string) => {
    return api.get(`/v1/organizations/${orgId}/invoices/${id}`)
  },
  create: async (orgId: string, data: Record<string, unknown>) => {
    return api.post(`/v1/organizations/${orgId}/invoices`, data)
  },
  getPdf: async (orgId: string, id: string) => {
    return api.get(`/v1/organizations/${orgId}/invoices/${id}/pdf`)
  },
}