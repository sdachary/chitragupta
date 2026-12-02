import { createClient } from '@/lib/supabase/client'

const CHITRAGUPTA_API_URL = process.env.NEXT_PUBLIC_CHITRAGUPTA_API_URL || 'https://chitragupta.vayalabs.in'

const ORG_ID_KEY = 'chitragupta.org_id'

export function getOrgId(): string | null {
  if (typeof window === 'undefined') return null
  return localStorage.getItem(ORG_ID_KEY)
}

export function setOrgId(orgId: string) {
  if (typeof window === 'undefined') return
  localStorage.setItem(ORG_ID_KEY, orgId)
}

export function clearOrgId() {
  if (typeof window === 'undefined') return
  localStorage.removeItem(ORG_ID_KEY)
}

async function getAuthToken(): Promise<string | null> {
  const supabase = createClient()
  const { data: { session } } = await supabase.auth.getSession()
  return session?.access_token ?? null
}

export async function fetchWithAuth(path: string, options: RequestInit = {}): Promise<Response> {
  const token = await getAuthToken()
  const headers = new Headers(options.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  return fetch(`${CHITRAGUPTA_API_URL}${path}`, { ...options, headers, credentials: 'include' })
}

export async function fetchWithAuthJson<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetchWithAuth(path, options)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

async function buildOrgPath(path: string): Promise<string> {
  const orgId = await resolveOrgId()
  if (!orgId) {
    throw new Error('No organization selected. Call setOrgId() first.')
  }
  return `/api/v1/organizations/${orgId}${path}`
}

export const api = {
  get: async <T = unknown>(path: string): Promise<T> => {
    const res = await fetchWithAuth(await buildOrgPath(path), { method: 'GET' })
    if (!res.ok) throw new Error(await res.text())
    return res.json()
  },
  post: async <T = unknown>(path: string, body?: unknown): Promise<T> => {
    const res = await fetchWithAuth(await buildOrgPath(path), {
      method: 'POST',
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!res.ok) throw new Error(await res.text())
    return res.json()
  },
  patch: async <T = unknown>(path: string, body?: unknown): Promise<T> => {
    const res = await fetchWithAuth(await buildOrgPath(path), {
      method: 'PATCH',
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!res.ok) throw new Error(await res.text())
    return res.json()
  },
  put: async <T = unknown>(path: string, body?: unknown): Promise<T> => {
    const res = await fetchWithAuth(await buildOrgPath(path), {
      method: 'PUT',
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!res.ok) throw new Error(await res.text())
    return res.json()
  },
  delete: async (path: string) => {
    const res = await fetchWithAuth(await buildOrgPath(path), { method: 'DELETE' })
    if (!res.ok) throw new Error(await res.text())
    return res.json()
  },
}

// Organization/workspace helpers
export async function fetchUserWorkspaces(): Promise<Array<{ id: string; name: string; role: string }>> {
  const supabase = createClient()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) return []

  const res = await fetch(`${CHITRAGUPTA_API_URL}/api/v1/organizations`, {
    headers: { Authorization: `Bearer ${session.access_token}` },
    credentials: 'include',
  })
  if (!res.ok) return []
  const data = await res.json()
  // The live route (api/auth/routes.js) answers with a bare array of
  // workspaces; the business route answers with { organizations: [...] }.
  // Both shapes are in the codebase, so both are read here.
  const list = Array.isArray(data) ? data : (data.organizations || [])
  return list.map((o: { id: string; name: string; role: string }) => ({ id: o.id, name: o.name, role: o.role })) || []
}

export async function selectFirstWorkspace(): Promise<string | null> {
  const workspaces = await fetchUserWorkspaces()
  if (workspaces.length > 0) {
    setOrgId(workspaces[0].id)
    return workspaces[0].id
  }
  return null
}

// The selected workspace, or the user's first one when nothing is picked yet.
// Every API path is scoped by this id — the browser has no database grant of
// its own (KAN-125).
export async function resolveOrgId(): Promise<string | null> {
  return getOrgId() || (await selectFirstWorkspace())
}