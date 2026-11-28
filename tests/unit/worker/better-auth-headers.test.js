import { describe, it, expect, jest } from '@jest/globals'
import { betterAuthForgetPassword, betterAuthFetch } from '../../../public/modules/auth/handlers/better-auth.js'

describe('server-side Better-Auth calls', () => {
  it('always carries chitragupta app context', async () => {
    const calls = []
    global.fetch = jest.fn(async (url, opts) => {
      calls.push({ url, opts })
      return { ok: true, status: 200, json: async () => ({ status: true }) }
    })
    await betterAuthForgetPassword('someone@example.com')
    const hdrs = calls[0].opts.headers
    expect(hdrs['x-app-name']).toBe('chitragupta')
    expect(hdrs['Origin']).toBe('https://chitragupta.vayalabs.in')
  })

  it('lets callers override headers', async () => {
    let seen
    global.fetch = jest.fn(async (_url, opts) => {
      seen = opts.headers
      return { ok: true, status: 200, json: async () => ({}) }
    })
    await betterAuthFetch('/verify', { headers: { Authorization: 'Bearer abc' } })
    expect(seen.Authorization).toBe('Bearer abc')
    expect(seen['x-app-name']).toBe('chitragupta')
  })
})
