// Partnership API error mapping (KAN-123).
//
// The handlers call into lib/, which is TypeScript — Jest cannot load those
// modules, so this file runs under vitest (see the test:lib script).
//
// Business conditions from lib/ (nothing approved to pay, unknown referral
// code) are client-input conditions, not server faults: they must not answer
// 500 with "Internal Server Error".
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { runPayoutHandler, attributeReferralHandler } from './handlers.js'

const env = {
  SUPABASE_URL: 'https://api.vayalabs.in',
  SUPABASE_SERVICE_ROLE_KEY: 'test-key',
  SUPABASE_SCHEMA: 'chitragupta',
}

const ctx = (body) => ({
  env,
  req: { json: async () => body, query: () => undefined, param: () => undefined },
  get: (key) => (key === 'organizationId' ? 'w1' : undefined),
  json: (obj, status = 200) => ({ status, body: obj }),
})

beforeEach(() => {
  // No commission entries, no referrals.
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([])))
})

describe('partnership API error mapping', () => {
  it('answers 400 with a reason when there is nothing approved to pay', async () => {
    const res = await runPayoutHandler(ctx({
      partner_id: 'partner-1',
      period_start: '2026-12-01',
      period_end: '2026-12-31',
    }))
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('INVALID_INPUT')
    expect(res.body.error.message).toMatch(/No approved commissions/)
  })

  it('answers 404 for an unknown referral code', async () => {
    const res = await attributeReferralHandler(ctx({ code: 'NOPE', sale_id: 'sale-1' }))
    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('NOT_FOUND')
  })

  it('still rejects a missing partner or period as invalid input', async () => {
    const res = await runPayoutHandler(ctx({ partner_id: 'partner-1' }))
    expect(res.status).toBe(400)
    expect(res.body.error.message).toMatch(/period_start/)
  })
})
