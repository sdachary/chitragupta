import { createBrowserClient } from '@supabase/ssr'
import { authClient } from '@/lib/better-auth/client'

const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || 'chitragupta'

interface BAUser {
  id: string
  email: string | null | undefined
  name?: string | null
}

interface BASession {
  token?: string | null
  user?: BAUser | null
  session?: { token?: string | null } | null
}

function baSessionToken(baSession: BASession | null | undefined) {
  return baSession?.session?.token ?? baSession?.token ?? null
}

function baToSupabaseUser(baUser: BAUser | null | undefined) {
  return baUser ? { id: baUser.id, email: baUser.email, user_metadata: { name: baUser.name } } : null
}

function baToSupabaseSession(baSession: BASession | null | undefined) {
  if (!baSession) return null
  return {
    access_token: baSessionToken(baSession),
    user: baToSupabaseUser(baSession.user),
  }
}

let cachedToken: string | null = null

function syncToken(baSession: BASession | null | undefined) {
  cachedToken = baSessionToken(baSession)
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

  const baAuth = {
    getUser: async () => {
      const { data, error } = await authClient.getSession()
      if (error) return { data: { user: null }, error }
      syncToken(data)
      return { data: { user: baToSupabaseUser(data?.user) }, error: null }
    },
    getSession: async () => {
      const { data, error } = await authClient.getSession()
      syncToken(data)
      return { data: { session: baToSupabaseSession(data) }, error }
    },
    signOut: async () => {
      const { error } = await authClient.signOut()
      cachedToken = null
      return { error }
    },
    signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
      const { data, error } = await authClient.signIn.email({ email, password })
      syncToken(data)
      if (error) return { data: { user: null, session: null }, error }
      return { data: { user: baToSupabaseUser(data?.user), session: baToSupabaseSession(data) }, error: null }
    },
    signUp: async ({ email, password, options }: { email: string; password: string; options?: { data?: { shop_name?: string } } }) => {
      const { data, error } = await authClient.signUp.email({
        email, password, name: options?.data?.shop_name || email, ...{ app: APP_NAME } as Record<string, string>
      })
      syncToken(data)
      if (error) {
        if (error.status === 422 || error.message?.toLowerCase().includes('already')) {
          return { data: { user: null, session: null }, error: { message: 'User already registered', status: 422 } }
        }
        return { data: { user: null, session: null }, error }
      }
      return { data: { user: baToSupabaseUser(data?.user), session: baToSupabaseSession(data) }, error: null }
    },
    resetPasswordForEmail: async (email: string, opts?: { redirectTo?: string }) => {
      const { error } = await authClient.requestPasswordReset({ email, redirectTo: opts?.redirectTo })
      return { error }
    },
    updateUser: async (attrs: { password?: string }) => {
      if (attrs.password) {
        const { error } = await authClient.changePassword({ newPassword: attrs.password, currentPassword: '' })
        return { data: { user: null }, error }
      }
      return { data: { user: null }, error: { message: 'only password updates supported' } }
    },
    onAuthStateChange: (callback: (event: string) => void) => {
      const session = authClient.$store.atoms.session
      const unsub = session.subscribe((value: { data?: { user?: unknown } } | null) => {
        callback(value?.data?.user ? 'SIGNED_IN' : 'SIGNED_OUT')
      })
      return { data: { subscription: { unsubscribe: unsub } } }
    },
  }

  // Proxy that lazily initializes the real client
  const lazyClient = new Proxy({} as ReturnType<typeof createBrowserClient>, {
    get(target, prop) {
      if (prop === 'auth') return baAuth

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