function touchSession() {
  localStorage.setItem('sessionLastActivity', Date.now().toString())
}

if (typeof window !== 'undefined') {
  ['click', 'keydown', 'scroll', 'mousemove', 'touchstart'].forEach(ev =>
    window.addEventListener(ev, touchSession, { passive: true })
  )
}

const BASE_AUTH = '/auth/v2'

async function authFetch(path: string, options: RequestInit = {}) {
  const res = await fetch(`${BASE_AUTH}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: res.statusText }))
    throw new Error(err.message || err.error || `HTTP ${res.status}`)
  }
  return res.json()
}

export const auth = {
  async getSession() {
    try {
      const data = await authFetch('/session')
      if (!data?.session) return { data: { session: null }, error: null }
      // Backend verify returns {valid:true, user:...}, adapt to Supabase-like shape
      const session = {
        user: data.user,
        access_token: data.session?.token || '',
        refresh_token: '',
        expires_at: data.session?.expiresAt
          ? Math.floor(new Date(data.session.expiresAt).getTime() / 1000)
          : Math.floor(Date.now() / 1000) + 3600,
      }
      // Cross-app check is done in proxy, but double-check here
      if (data.user?.app && data.user.app !== 'chitragupta') {
        return { data: { session: null }, error: new Error(`Access denied: this account is not registered with chitragupta.`) }
      }
      return { data: { session }, error: null }
    } catch (err) {
      return { data: { session: null }, error: err }
    }
  },

  async signup(data: { email: string; password: string; fullName: string; businessName?: string; inviteCode?: string }) {
    try {
      const body = {
        email: data.email,
        password: data.password,
        name: data.fullName,
        app: 'chitragupta',
      }
      const res = await authFetch('/sign-up/email', {
        method: 'POST',
        body: JSON.stringify(body),
      })
      // If linking existing account
      if (res?.linking === true) {
        window.location.href = `/login?linking=true&email=${encodeURIComponent(data.email)}`
        return { data: null, error: null }
      }
      touchSession()
      return { data: res, error: null }
    } catch (err) {
      return { data: null, error: err }
    }
  },

  async login({ email, password }: { email: string; password: string }) {
    try {
      const res = await authFetch('/sign-in/email', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      })
      touchSession()
      return { data: res, error: null }
    } catch (err) {
      return { data: null, error: err }
    }
  },

  async logout() {
    try {
      await authFetch('/sign-out', { method: 'POST' })
    } catch (e) {
      console.error('Logout error', e)
    }
    ['token', 'refreshToken', 'userId', 'organizationId', 'organizations', 'role', 'sessionLastActivity', 'chitragupta-theme'].forEach(k => localStorage.removeItem(k))
    window.location.href = '/login.html'
  },

  async forgotPassword(email: string, redirectTo?: string) {
    try {
      const res = await authFetch('/forget-password', {
        method: 'POST',
        body: JSON.stringify({ email, redirectTo: redirectTo || window.location.origin + '/reset-password.html', app: 'chitragupta' }),
      })
      return { data: res, error: null }
    } catch (err) {
      return { data: null, error: err }
    }
  },

  async resetPassword(token: string, newPassword: string) {
    try {
      const res = await authFetch('/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword }),
      })
      return { data: res, error: null }
    } catch (err) {
      return { data: null, error: err }
    }
  },

  getToken: () => null, // Cookie-only — no token in localStorage
  isAuthenticated: async () => {
    const { data } = await auth.getSession()
    return !!data?.session?.user
  },

  // Ensure local user + org exist and populate localStorage (cookie session).
  async bootstrapOrg(inviteCode?: string, dateOfBirth?: string) {
    try {
      const { data } = await auth.getSession()
      const email = data?.session?.user?.email
      if (!email) return null

      const name = data.session.user.name || email.split('@')[0]
      await fetch('/api/v1/users/register', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        // dateOfBirth only exists on fresh signups; logins omit it and the
        // row keeps its NULL rather than failing validation.
        body: JSON.stringify({ email, name, ...(dateOfBirth ? { date_of_birth: dateOfBirth } : {}) }),
      })

      if (inviteCode) {
        await fetch('/api/v1/auth/accept-invite', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: inviteCode }),
        })
      }

      const orgsRes = await fetch('/api/v1/auth/orgs', { credentials: 'include' })
      let orgs: { id: string; role?: string }[] = orgsRes.ok ? await orgsRes.json() : []
      let org = orgs.find((o) => o.id === localStorage.getItem('organizationId')) || orgs[0]

      if (!org) {
        const createRes = await fetch('/api/v1/organizations', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: `${name}'s Business` }),
        })
        if (createRes.ok) {
          org = await createRes.json()
          orgs = [org]
        }
      }

      if (org) {
        localStorage.setItem('organizationId', org.id)
        localStorage.setItem('organizations', JSON.stringify(orgs))
        localStorage.setItem('role', org.role || 'OWNER')
      }

      const meRes = await fetch('/api/v1/users/me', { credentials: 'include' })
      if (meRes.ok) {
        const me = await meRes.json()
        localStorage.setItem('userId', me.id)
      }
      return org || null
    } catch {
      return null
    }
  },

  // These are now fetched from backend /api/v1/auth/* using cookie auth
  getCurrentOrg: () => {
    const orgId = localStorage.getItem('organizationId')
    const orgs = auth.getOrganizationsList()
    return orgs.find((o) => o.id === orgId) || orgs[0]
  },

  getOrganizationsList: (): { id: string }[] => {
    const stored = localStorage.getItem('organizations')
    return stored ? JSON.parse(stored) : []
  },

  getRole: () => localStorage.getItem('role'),

  hasPermission: (permission: string) => {
    const role = auth.getRole()
    const permissions: Record<string, Record<string, boolean>> = {
      OWNER: { canDeleteOrg: true, canManageBilling: true, canManageMembers: true, canManageTransactions: true, canManageServices: true, canInviteMembers: true },
      ADMIN: { canDeleteOrg: false, canManageBilling: false, canManageMembers: true, canManageTransactions: true, canManageServices: true, canInviteMembers: true },
      MEMBER: { canDeleteOrg: false, canManageBilling: false, canManageMembers: false, canManageTransactions: false, canManageServices: false, canInviteMembers: false },
    }
    return permissions[role || 'MEMBER']?.[permission] ?? false
  },
}