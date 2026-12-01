// Partnership commission rules (KAN-116).
//
// The commission a partner earns is money the shop will pay out, so the
// arithmetic is checked here rather than discovered on a payout day.
import { describe, it, expect } from 'vitest'
import {
  computeCommission,
  computeCommissionPaise,
  fromPaise,
  isRuleEffective,
  selectCommissionRule,
  summarizeCommissions,
  type CommissionEntry,
  type CommissionRule,
} from './commission'

const percentageRule = (rate: number, extra: Partial<CommissionRule> = {}): CommissionRule => ({
  name: 'Partner sale commission',
  commission_type: 'percentage',
  rate,
  fixed_amount: 0,
  basis: 'sale_value',
  ...extra,
})

describe('computeCommissionPaise', () => {
  it('takes a percentage of the base', () => {
    // ₹1000 base at 2.5% = ₹25
    expect(computeCommissionPaise(percentageRule(2.5), 100000)).toBe(2500)
  })

  it('rounds half up at paise', () => {
    expect(computeCommissionPaise(percentageRule(10), 333)).toBe(33)
    expect(computeCommissionPaise(percentageRule(10), 335)).toBe(34)
  })

  it('ignores the base for a fixed rule', () => {
    const rule: CommissionRule = {
      name: 'Flat',
      commission_type: 'fixed',
      rate: 0,
      fixed_amount: 500,
      basis: 'sale_value',
    }
    expect(computeCommissionPaise(rule, 100000)).toBe(50000)
    expect(computeCommissionPaise(rule, 1000)).toBe(50000)
  })

  it('earns nothing on an empty base', () => {
    expect(computeCommissionPaise(percentageRule(5), 0)).toBe(0)
    expect(computeCommissionPaise(percentageRule(5), -100)).toBe(0)
  })

  it('applies the floor and the cap to the commission, not the base', () => {
    const withFloor = percentageRule(1, { min_amount: 50 })
    expect(computeCommissionPaise(withFloor, 1000)).toBe(5000)

    const withCap = percentageRule(50, { max_amount: 100 })
    expect(computeCommissionPaise(withCap, 100000)).toBe(10000)
  })

  it('reports rupees and paise together', () => {
    expect(computeCommission(percentageRule(2.5), 100000)).toEqual({
      amountPaise: 2500,
      amount: 25,
      basePaise: 100000,
    })
    expect(fromPaise(2500)).toBe(25)
  })
})

describe('selectCommissionRule', () => {
  const onDate = '2026-12-01'

  it('prefers the partner rule over the workspace default', () => {
    const rules: CommissionRule[] = [
      percentageRule(2, { partner_id: null }),
      percentageRule(5, { partner_id: 'partner-1' }),
    ]
    expect(selectCommissionRule(rules, { partnerId: 'partner-1', onDate })?.rate).toBe(5)
  })

  it('falls back to the workspace default', () => {
    const rules: CommissionRule[] = [
      percentageRule(2, { partner_id: null }),
      percentageRule(5, { partner_id: 'partner-1' }),
    ]
    expect(selectCommissionRule(rules, { partnerId: 'partner-2', onDate })?.rate).toBe(2)
  })

  it('ignores a rule for another partner', () => {
    const rules: CommissionRule[] = [percentageRule(5, { partner_id: 'partner-1' })]
    expect(selectCommissionRule(rules, { partnerId: 'partner-2', onDate })).toBeNull()
  })

  it('ignores inactive and out-of-window rules', () => {
    const rules: CommissionRule[] = [
      percentageRule(9, { is_active: false }),
      percentageRule(8, { effective_from: '2026-12-15' }),
      percentageRule(7, { effective_to: '2026-11-30' }),
    ]
    expect(selectCommissionRule(rules, { partnerId: null, onDate })).toBeNull()
    expect(isRuleEffective(rules[1], onDate)).toBe(false)
    expect(isRuleEffective(rules[2], onDate)).toBe(false)
  })

  it('takes the most recently effective rule of the same specificity', () => {
    const rules: CommissionRule[] = [
      percentageRule(2, { effective_from: '2026-01-01' }),
      percentageRule(4, { effective_from: '2026-06-01' }),
    ]
    expect(selectCommissionRule(rules, { partnerId: null, onDate })?.rate).toBe(4)
  })
})

describe('summarizeCommissions', () => {
  const entry = (status: CommissionEntry['status'], amountPaise: number): CommissionEntry =>
    ({
      amount_paise: amountPaise,
      amount: fromPaise(amountPaise),
      status,
    }) as CommissionEntry

  it('totals each status', () => {
    const summary = summarizeCommissions([
      entry('pending', 1000),
      entry('approved', 2000),
      entry('paid', 4000),
      entry('void', 8000),
    ])
    expect(summary).toEqual({
      count: 4,
      pendingPaise: 1000,
      approvedPaise: 2000,
      paidPaise: 4000,
      voidPaise: 8000,
      totalPaise: 15000,
    })
  })

  it('is empty for no entries', () => {
    expect(summarizeCommissions([]).totalPaise).toBe(0)
  })
})
