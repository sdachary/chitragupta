import { describe, it, expect } from '@jest/globals'
import { extractToken } from '../../../api/middleware/auth.js'

const ctx = (cookie, auth) => ({
  req: {
    header: (name) => (name === 'Cookie' ? cookie : name === 'Authorization' ? auth : null),
  },
})

describe('auth session token extraction', () => {
  it('reads the app cookie in full (the token is opaque and never truncated)', () => {
    expect(extractToken(ctx('chitragupta_token=short123.sig456'))).toBe('short123.sig456')
  })

  it('reads the app cookie when it is not the first cookie', () => {
    expect(extractToken(ctx('foo=bar; chitragupta_token=abc123'))).toBe('abc123')
  })

  it('reads Authorization Bearer token', () => {
    expect(extractToken(ctx('', 'Bearer abc123'))).toBe('abc123')
  })

  it('returns null when no session cookie exists', () => {
    expect(extractToken(ctx('foo=bar'))).toBeNull()
  })
})
