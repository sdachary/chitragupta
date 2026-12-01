// Local auth client — replaces Better-Auth React client (decommissioned 2026-12-01).
// Provides same interface but uses local JWT + Supabase endpoints.

const baseURL = typeof window !== "undefined"
  ? `${window.location.origin}/api/auth`
  : "http://localhost:3000/api/auth"

function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null
  const match = document.cookie.match(new RegExp(`${name}=([^;]+)`))
  return match ? match[1] : null
}

async function fetchWithAuth(path: string, options: RequestInit = {}) {
  const token = getCookie('chitragupta_token')
  const headers = new Headers(options.headers)
  headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  
  const res = await fetch(`${baseURL}${path}`, { ...options, headers })
  return res
}

export const authClient = {
  // Session management
  async getSession() {
    try {
      const res = await fetchWithAuth('/verify', { method: 'GET' })
      if (!res.ok) return { data: { user: null, session: null }, error: { message: 'No session' } }
      const data = await res.json()
      return { data: { user: data.user, session: data.session }, error: null }
    } catch (error) {
      return { data: { user: null, session: null }, error: { message: String(error) } }
    }
  },

  // Sign in
  signIn: {
    email: async ({ email, password }: { email: string; password: string }) => {
      try {
        const res = await fetchWithAuth('/sign-in', {
          method: 'POST',
          body: JSON.stringify({ email, password })
        })
        const data = await res.json()
        if (!res.ok) return { data: { user: null, session: null }, error: { message: data.message || 'Invalid email or password' } }
        return { data: { user: data.user, session: { token: data.token, user: data.user } }, error: null }
      } catch (error) {
        return { data: { user: null, session: null }, error: { message: String(error) } }
      }
    }
  },

  // Sign up
  signUp: {
    email: async ({ email, password, name }: { email: string; password: string; name?: string }) => {
      try {
        const res = await fetchWithAuth('/sign-up', {
          method: 'POST',
          body: JSON.stringify({ email, password, fullName: name || email, businessName: name || email })
        })
        const data = await res.json()
        if (!res.ok) {
          if (res.status === 409 || res.status === 422 || data.message?.toLowerCase().includes('already')) {
            return { data: { user: null, session: null }, error: { message: 'User already registered', status: 422 } }
          }
          return { data: { user: null, session: null }, error: { message: data.message || 'Registration failed' } }
        }
        return { data: { user: data.user, session: { token: data.token, user: data.user } }, error: null }
      } catch (error) {
        return { data: { user: null, session: null }, error: { message: String(error) } }
      }
    }
  },

  // Sign out
  async signOut() {
    try {
      const token = getCookie('chitragupta_token')
      if (token) {
        await fetchWithAuth('/sign-out', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}` }
        })
      }
    } catch {}
    // Clear cookie
    if (typeof document !== 'undefined') {
      document.cookie = 'chitragupta_token=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure; SameSite=Lax'
    }
    return { error: null }
  },

  // Password reset
  async requestPasswordReset({ email, redirectTo }: { email: string; redirectTo?: string }) {
    try {
      const res = await fetchWithAuth('/forget-password', {
        method: 'POST',
        body: JSON.stringify({ email, redirectTo })
      })
      const data = await res.json()
      return { error: data.message ? { message: data.message } : null }
    } catch (error) {
      return { error: { message: String(error) } }
    }
  },

  // Password change (not implemented yet)
  async changePassword({ newPassword, currentPassword }: { newPassword: string; currentPassword: string }) {
    return { error: { message: 'Password change not implemented yet' } }
  },

  // Auth state subscription (polling-based)
  $store: {
    atoms: {
      session: {
        subscribe: (callback: (value: { data?: { user?: unknown } } | null) => void) => {
          const check = async () => {
            try {
              const res = await fetchWithAuth('/verify', { method: 'GET' })
              if (res.ok) {
                const data = await res.json()
                callback(data.valid ? { data: { user: data.user } } : null)
              } else {
                callback(null)
              }
            } catch {
              callback(null)
            }
          }
          
          check()
          const interval = setInterval(check, 30_000)
          return { unsubscribe: () => clearInterval(interval) }
        }
      }
    }
  }
}