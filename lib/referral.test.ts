// Referrals and attribution (KAN-117).
import { describe, it, expect } from 'vitest'
import {
  attributeReferral,
  computeReferralCommissionPaise,
  createReferral,
  findReferralByCode,
  generateReferralCode,
  isValidReferralCode,
  isWithinAttributionWindow,
  normalizeAttributionWindow,
  normalizeReferralCode,
  referralRule,
  type Referral,
} from './referral'
import { createFakeDb } from '../tests/helpers/fake-db'

const referralRow = (overrides: Partial<Referral> = {}): Referral =>
  ({
    id: 'ref-1',
    workspace_id: 'w1',
    partner_id: 'partner-1',
    code: 'AB12CD',
    referrer_name: 'Asha',
    referrer_phone: null,
    attribution_window_days: 30,
    commission_type: 'percentage',
    rate: 2,
    fixed_amount: 0,
    status: 'active',
    total_referred: 0,
    total_earned: 0,
    last_clicked_at: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }) as Referral

describe('referral codes', () => {
  it('generates a readable code', () => {
    const code = generateReferralCode()
    expect(code).toHaveLength(6)
    expect(isValidReferralCode(code)).toBe(true)
    // no ambiguous characters
    expect(code).not.toMatch(/[IO01]/)
  })

  it('normalises what a customer types', () => {
    expect(normalizeReferralCode(' ab12cd ')).toBe('AB12CD')
    expect(isValidReferralCode('ab12cd')).toBe(true)
    expect(isValidReferralCode('!!')).toBe(false)
  })
})

describe('attribution window', () => {
  it('snaps to 7, 15 or 30 days', () => {
    expect(normalizeAttributionWindow(7)).toBe(7)
    expect(normalizeAttributionWindow(15)).toBe(15)
    expect(normalizeAttributionWindow(30)).toBe(30)
    expect(normalizeAttributionWindow(10)).toBe(7)
    expect(normalizeAttributionWindow(20)).toBe(15)
    expect(normalizeAttributionWindow(null)).toBe(30)
  })

  it('counts a sale inside the window', () => {
    const clicked = '2026-12-01T00:00:00.000Z'
    expect(isWithinAttributionWindow(clicked, '2026-12-10T00:00:00.000Z', 15)).toBe(true)
    expect(isWithinAttributionWindow(clicked, '2026-12-20T00:00:00.000Z', 15)).toBe(false)
    expect(isWithinAttributionWindow(clicked, '2026-11-20T00:00:00.000Z', 15)).toBe(false)
  })
})

describe('referral commission', () => {
  it('uses the referral rate on the sale value', () => {
    expect(computeReferralCommissionPaise(referralRow(), 100000)).toBe(2000)
  })

  it('builds a rule that points at the partner', () => {
    const rule = referralRule(referralRow())
    expect(rule.partner_id).toBe('partner-1')
    expect(rule.basis).toBe('sale_value')
  })
})

describe('attributeReferral', () => {
  const dbWithReferral = () =>
    createFakeDb({
      referrals: [referralRow({ last_clicked_at: '2026-12-01T00:00:00.000Z' })],
      commission_entries: [],
    })

  it('credits the partner inside the window', async () => {
    const db = dbWithReferral()
    const result = await attributeReferral(db as never, {
      workspaceId: 'w1',
      code: 'ab12cd',
      saleId: 'sale-1',
      saleAmountPaise: 100000,
      at: '2026-12-05T00:00:00.000Z',
    })

    expect(result.attributed).toBe(true)
    expect(result.reason).toBe('ok')
    expect(result.entry?.amount_paise).toBe(2000)
    expect(result.entry?.status).toBe('pending')
    expect(db.tables.commission_entries).toHaveLength(1)
    expect(db.tables.referrals[0].total_referred).toBe(1)
    expect(db.tables.referrals[0].total_earned).toBe(20)
  })

  it('does not credit a sale that lands outside the window', async () => {
    const db = dbWithReferral()
    const result = await attributeReferral(db as never, {
      workspaceId: 'w1',
      code: 'AB12CD',
      saleId: 'sale-2',
      saleAmountPaise: 100000,
      at: '2027-01-15T00:00:00.000Z',
    })

    expect(result.attributed).toBe(false)
    expect(result.reason).toBe('outside_window')
    expect(db.tables.commission_entries).toHaveLength(0)
  })

  it('never credits the same sale twice', async () => {
    const db = dbWithReferral()
    await attributeReferral(db as never, {
      workspaceId: 'w1',
      code: 'AB12CD',
      saleId: 'sale-3',
      saleAmountPaise: 100000,
      at: '2026-12-05T00:00:00.000Z',
    })
    const second = await attributeReferral(db as never, {
      workspaceId: 'w1',
      code: 'AB12CD',
      saleId: 'sale-3',
      saleAmountPaise: 100000,
      at: '2026-12-05T00:00:00.000Z',
    })

    expect(second.attributed).toBe(false)
    expect(second.reason).toBe('already_attributed')
    expect(db.tables.commission_entries).toHaveLength(1)
  })

  it('refuses an unknown code', async () => {
    const db = dbWithReferral()
    await expect(
      attributeReferral(db as never, {
        workspaceId: 'w1',
        code: 'NOPE12',
        saleId: 'sale-4',
        saleAmountPaise: 100000,
      }),
    ).rejects.toThrow(/unknown referral code/)
  })

  it('finds a referral by code regardless of case', async () => {
    const db = dbWithReferral()
    const found = await findReferralByCode(db as never, { workspaceId: 'w1', code: 'ab12cd' })
    expect(found?.code).toBe('AB12CD')
  })
})

describe('createReferral', () => {
  it('stores the partner, the window and the rate', async () => {
    const db = createFakeDb({ referrals: [] })
    const referral = await createReferral(db as never, {
      workspaceId: 'w1',
      partnerId: 'partner-1',
      referrerName: '  Asha  ',
      windowDays: 15,
      rate: 3,
    })

    expect(referral.code).toHaveLength(6)
    expect(referral.referrer_name).toBe('Asha')
    expect(referral.attribution_window_days).toBe(15)
    expect(referral.rate).toBe(3)
    expect(referral.status).toBe('active')
  })

  it('rejects a code that cannot be read', async () => {
    const db = createFakeDb({ referrals: [] })
    await expect(
      createReferral(db as never, {
        workspaceId: 'w1',
        partnerId: 'partner-1',
        referrerName: 'Asha',
        code: '!!',
      }),
    ).rejects.toThrow(/invalid referral code/)
  })
})
