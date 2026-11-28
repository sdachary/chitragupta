import { describe, it, expect } from '@jest/globals'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Regression pins for the shared auth-email link behaviour (chitragupta#22):
// /api/auth/verify-email must reach Better-Auth, and its 302 must reach the
// browser instead of being flattened into an HTML page served at the auth path.
const worker = readFileSync(join(process.cwd(), 'public', '_worker.js'), 'utf8')
const proxy = readFileSync(join(process.cwd(), 'public', 'modules', 'worker', 'auth-proxy.js'), 'utf8')

describe('auth email link proxy', () => {
  it('routes /api/auth/verify-email to the Better-Auth proxy', () => {
    expect(worker).toMatch(/url\.pathname === '\/api\/auth\/verify-email'/)
    expect(worker).toMatch(/return handleAuthProxy\(request, env\)/)
  })

  it('does not flatten Better-Auth redirects', () => {
    expect(proxy).toMatch(/redirect: 'manual'/)
    expect(proxy).not.toMatch(/redirect: 'follow'/)
  })

  it('still forwards Set-Cookie for sessions', () => {
    expect(proxy).toMatch(/set-cookie/)
  })

  it('clears the __Secure session cookies on sign-out', () => {
    expect(proxy).toMatch(/__Secure-better-auth\.session_token/)
    expect(proxy).toMatch(/__Secure-better-auth\.session_data/)
  })
})

describe('dashboard state module', () => {
  it('keeps the toast skeleton from shadowing the real state module', () => {
    const root = process.cwd()
    expect(existsSync(`${root}/src/state.js`)).toBe(false)
    expect(existsSync(`${root}/src/state.ts`)).toBe(true)
    expect(readFileSync(`${root}/dashboard.html`, 'utf8')).toMatch(/src="src\/toast\.js"/)
  })
})
