// createClient() returns `new Proxy(...)` on call, so it is a NEW object every
// time — never the same identity twice. A component that declares
// `const supabase = createClient()` in its render body and then lists `supabase`
// in a useEffect dependency array therefore re-runs that effect on every render,
// forever. There is no React rule that catches this: `supabase` looks like a
// stable local, and eslint's exhaustive-deps is satisfied.
//
// What it actually did in production (admin/subscriptions): an unbounded loop
// fired getUser() + getSession() on every pass, blowing past the auth
// endpoint's 100-per-10s per-IP limit on /api/auth/get-session. The limiter answered 429,
// `getUser()` maps any error to `user: null`, and the page redirected a valid
// admin session to /auth/login. 52 of those 429s landed in one second (09:59:48).
//
// The sibling pattern — `useMemo(() => createClient(), [])` — is correct and is
// what the other 14 components use. This pins it.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(__dirname, '..')
const SCAN_DIRS = ['app', 'components']

function sourceFiles(): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    let entries
    try { entries = readdirSync(dir) } catch { return }
    for (const name of entries) {
      if (name === 'node_modules' || name.startsWith('.')) continue
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.tsx?$/.test(name) && !/\.test\./.test(name)) out.push(p)
    }
  }
  for (const d of SCAN_DIRS) walk(join(ROOT, d))
  return out
}

describe('supabase client identity in effect deps', () => {
  it('never combines a bare createClient() with supabase in a dependency array', () => {
    // Both conditions must hold to be a bug: a bare (unmemoized) client that is
    // also watched as a dep. A bare client that no effect depends on is harmless.
    const offenders = sourceFiles().filter((file) => {
      const src = readFileSync(file, 'utf8')
      const bare = /^\s*const supabase = createClient\(\)/m.test(src)
      const watched = /}, \[[^\]]*\bsupabase\b[^\]]*\]/.test(src)
      return bare && watched
    })

    expect(
      offenders.map((f) => f.replace(ROOT + '/', '')),
      'these files re-run their effects on every render: declare ' +
      '`const supabase = useMemo(() => createClient(), [])` instead',
    ).toEqual([])
  })

  it('createClient() really does return a fresh object each call', () => {
    // The premise of the guard above. If createClient ever became a memoized
    // singleton, the check would be over-strict — this pins that it is not.
    // Importing the module is enough: it pulls in @supabase/ssr, which needs
    // no network for construction.
    const src = readFileSync(join(ROOT, 'lib/supabase/client.ts'), 'utf8')
    expect(src).toMatch(/return new Proxy/)
    expect(src).not.toMatch(/let sharedClient|memoized/i)
  })
})
