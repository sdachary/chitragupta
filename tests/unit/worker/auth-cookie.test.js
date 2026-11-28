import { describe, it, expect } from '@jest/globals'
import { extractToken } from '../../../public/modules/middleware/auth.js'

const ctx = (cookie) => ({ req: { header: (name) => (name === 'Cookie' ? cookie : null) } })

describe('auth session token extraction', () => {
  it('reads the real HTTPS Better-Auth cookie name and strips the signature', () => {
    expect(extractToken(ctx('__Secure-better-auth.session_token=short123.sig456'))).toBe('short123')
  })

  it('still reads the legacy non-prefixed cookie name', () => {
    expect(extractToken(ctx('better-auth.session_token=short123.sig456'))).toBe('short123')
  })

  it('reads the app cookie and strips the signature', () => {
    expect(extractToken(ctx('chitragupta_token=short123.sig456'))).toBe('short123')
  })

  it('returns null when no session cookie exists', () => {
    expect(extractToken(ctx('foo=bar'))).toBeNull()
  })
})
