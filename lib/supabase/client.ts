import { createBrowserClient } from '@supabase/ssr'

const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || 'chitragupta'

// Local auth client - replaces Better-Auth client (BA decommissioned 2026-12-01)
// Uses JWT tokens stored in chitragupta_token cookie

interface LocalUser {
  id: string
  email: string | null | undefined
  name?: string | null
}

interface LocalSession {
  access_token?: string | null
  user?: LocalUser | null
}

function localSessionToken(localSession: LocalSession | null | undefined) {
  return localSession?.access_token ?? null
}

function localToSupabaseUser(localUser: LocalUser | null | undefined) {
  return localUser ? { id: localUser.id, email: localUser.email, user_metadata: { name: localUser.name } } : null
}

function localToSupabaseSession(localSession: LocalSession | null | undefined) {
  if (!localSession) return null
  return {
    access_token: localSessionToken(localSession),
    user: localToSupabaseUser(localSession.user),
  }
}

let cachedToken: string | null = null

function syncToken(localSession: LocalSession | null | undefined) {
  cachedToken = localSessionToken(localSession)
}

// The refresh token lives in the HttpOnly chitragupta_refresh cookie, so the
// browser posts it automatically. The server rotates the pair and swaps both
// cookies (KAN-124).
async function refreshSession(): Promise<boolean> {
  try {
    const res = await fetch(`${window.location.origin}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    if (!res.ok) return false
    const data = await res.json()
    if (data?.token) syncToken({ access_token: data.token })
    return Boolean(data?.token)
  } catch {
    return false
  }
}

// Lazy Supabase client - only creates real client on first access
function createLazyClient() {
  let realClient: ReturnType<typeof createBrowserClient> | null = null
  let initError: Error | null = null

  function getRealClient() {
    if (realClient) return realClient
    if (initError) throw initError

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

    if (!supabaseUrl || !supabaseAnonKey) {
      // Don't throw at init time - only when actually used
      initError = new Error('Missing Supabase environment variables')
      return null
    }

    try {
      realClient = createBrowserClient(
        supabaseUrl,
        supabaseAnonKey,
        {
          db: { schema: 'chitragupta' },
          global: {
            fetch: async (input: URL | RequestInfo, init?: RequestInit) => {
              const req = new Request(input, init)
              if (cachedToken) req.headers.set('X-Access-Token', cachedToken)
              return fetch(req)
            },
          },
        }
      )
    } catch (error) {
      initError = error instanceof Error ? error : new Error(String(error))
      return null
    }

    return realClient
  }

  // Local auth methods - replace Better-Auth client
  const localAuth = {
    getUser: async () => {
      try {
        let res = await fetch(`${window.location.origin}/api/auth/verify`, { headers: authHeaders() })
        // The access session expired but the refresh token is still valid:
        // rotate it silently and retry once.
        if (res.status === 401 && (await refreshSession())) {
          res = await fetch(`${window.location.origin}/api/auth/verify`, { headers: authHeaders() })
        }
        if (!res.ok) return { data: { user: null }, error: { message: 'Invalid token' } }
        const data = await res.json()
        if (!data.valid) return { data: { user: null }, error: { message: 'Invalid token' } }
        syncToken({ access_token: getLocalToken() })
        return { data: { user: localToSupabaseUser(data.user) }, error: null }
      } catch (error) {
        return { data: { user: null }, error: { message: String(error) } }
      }
    },
    getSession: async () => {
      try {
        let res = await fetch(`${window.location.origin}/api/auth/verify`, { headers: authHeaders() })
        if (res.status === 401 && (await refreshSession())) {
          res = await fetch(`${window.location.origin}/api/auth/verify`, { headers: authHeaders() })
        }
        if (!res.ok) return { data: { session: null }, error: { message: 'Invalid token' } }
        const data = await res.json()
        if (!data.valid) return { data: { session: null }, error: { message: 'Invalid token' } }
        syncToken({ access_token: getLocalToken() })
        return { data: { session: localToSupabaseSession({ access_token: getLocalToken(), user: data.user }) }, error: null }
      } catch (error) {
        return { data: { session: null }, error: { message: String(error) } }
      }
    },
    signOut: async () => {
      try {
        // Always tell the server — the session lives in an HttpOnly cookie.
        await fetch(`${window.location.origin}/api/auth/sign-out`, { method: 'POST' })
      } catch {}
      cachedToken = null
      // Clear cookie
      document.cookie = 'chitragupta_token=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure; SameSite=Lax'
      return { error: null }
    },
    signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
      try {
        const res = await fetch(`${window.location.origin}/api/auth/sign-in`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        })
        const data = await res.json()
        if (!res.ok) return { data: { user: null, session: null }, error: { message: data.message || 'Invalid email or password' } }
        
        syncToken({ access_token: data.token })
        // Cookie is set by server via Set-Cookie header
        return { data: { user: localToSupabaseUser(data.user), session: localToSupabaseSession({ access_token: data.token, user: data.user }) }, error: null }
      } catch (error) {
        return { data: { user: null, session: null }, error: { message: String(error) } }
      }
    },
    signUp: async ({ email, password, options }: { email: string; password: string; options?: { data?: { shop_name?: string } } }) => {
      try {
        const res = await fetch(`${window.location.origin}/api/auth/sign-up`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, fullName: options?.data?.shop_name || email, businessName: options?.data?.shop_name || email, ...{ app: APP_NAME } as Record<string, string> })
        })
        const data = await res.json()
        if (!res.ok) {
          if (res.status === 409 || res.status === 422 || data.message?.toLowerCase().includes('already')) {
            return { data: { user: null, session: null }, error: { message: 'User already registered', status: 422 } }
          }
          return { data: { user: null, session: null }, error: { message: data.message || 'Registration failed' } }
        }
        syncToken({ access_token: data.token })
        return { data: { user: localToSupabaseUser(data), session: localToSupabaseSession({ access_token: data.token, user: data }) }, error: null }
      } catch (error) {
        return { data: { user: null, session: null }, error: { message: String(error) } }
      }
    },
    resetPasswordForEmail: async (email: string, opts?: { redirectTo?: string }) => {
      try {
        // The route is /api/auth/recover — /api/auth/forget-password does not exist.
        const res = await fetch(`${window.location.origin}/api/auth/recover`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, redirectTo: opts?.redirectTo })
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) return { error: { message: data.message || data.error?.message || 'Failed to send the reset email' } }
        return { error: null }
      } catch (error) {
        return { error: { message: String(error) } }
      }
    },
    updateUser: async (attrs: { password?: string }) => {
      if (attrs.password) {
        // Local password change would need a separate endpoint
        return { data: { user: null }, error: { message: 'Password change not implemented yet' } }
      }
      return { data: { user: null }, error: { message: 'only password updates supported' } }
    },
    onAuthStateChange: (callback: (event: string) => void) => {
      // Simple polling-based auth state change (no real-time)
      const checkAuth = async () => {
        try {
          const res = await fetch(`${window.location.origin}/api/auth/verify`, { headers: authHeaders() })
          const data = await res.json()
          callback(data.valid ? 'SIGNED_IN' : 'SIGNED_OUT')
        } catch {
          callback('SIGNED_OUT')
        }
      }
      
      // Initial check
      checkAuth()
      
      // Poll every 30 seconds
      const interval = setInterval(checkAuth, 30_000)
      
      return { data: { subscription: { unsubscribe: () => clearInterval(interval) } } }
    },
  }

  function getLocalToken() {
    // Try cookie first
    const cookieMatch = document.cookie.match(/chitragupta_token=([^;]+)/)
    if (cookieMatch) return cookieMatch[1]
    
    // Try Authorization header (for API calls)
    return null
  }

  // The session cookie is HttpOnly, so document.cookie cannot see it — the
  // browser sends it on same-origin requests and the server resolves it.
  // A Bearer header is added when the token happens to be readable.
  function authHeaders(): Record<string, string> {
    const token = getLocalToken()
    return token ? { Authorization: `Bearer ${token}` } : {}
  }

  // Proxy that lazily initializes the real client
  const lazyClient = new Proxy({} as ReturnType<typeof createBrowserClient>, {
    get(target, prop) {
      if (prop === 'auth') return localAuth

      const client = getRealClient()
      if (!client) {
        // Return a dummy function/object that will throw when actually called
        if (prop === 'from' || prop === 'rpc' || prop === 'functions' || prop === 'storage' || prop === 'realtime') {
          return new Proxy(() => {}, {
            apply() {
              throw new Error('Supabase client not initialized - missing environment variables')
            }
          })
        }
        return undefined
      }
      return Reflect.get(client, prop)
    }
  })

  return lazyClient
}

export function createClient() {
  return createLazyClient()
}