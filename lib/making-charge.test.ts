// Making charges (KAN-120).
import { describe, it, expect } from 'vitest'
import { calculateMakingCharge, normalizeMakingChargeMode } from './making-charge'

describe('calculateMakingCharge', () => {
  it('charges per gram', () => {
    // ₹50 per gram over 10 g = ₹500
    expect(
      calculateMakingCharge({ mode: 'per_gram', value: 50, weightGrams: 10 }),
    ).toEqual({ grossPaise: 50000, discountPaise: 0, makingChargePaise: 50000 })
  })

  it('charges per item', () => {
    expect(calculateMakingCharge({ mode: 'per_item', value: 250 })).toEqual({
      grossPaise: 25000,
      discountPaise: 0,
      makingChargePaise: 25000,
    })
  })

  it('charges a percent of the gold value', () => {
    // 10% of a ₹10000 gold value = ₹1000
    expect(
      calculateMakingCharge({ mode: 'percentage', percent: 10, goldValuePaise: 1000000 }),
    ).toEqual({ grossPaise: 100000, discountPaise: 0, makingChargePaise: 100000 })
  })

  it('takes the discount off the making charge', () => {
    expect(
      calculateMakingCharge({ mode: 'per_item', value: 1000, discountPercent: 25 }),
    ).toEqual({ grossPaise: 100000, discountPaise: 25000, makingChargePaise: 75000 })
  })

  it('never goes below zero', () => {
    expect(calculateMakingCharge({ mode: 'per_gram', value: 50, weightGrams: 0 }).makingChargePaise).toBe(0)
    expect(
      calculateMakingCharge({ mode: 'percentage', percent: 10, goldValuePaise: 0 }).makingChargePaise,
    ).toBe(0)
  })

  it('treats an unknown mode as a percentage', () => {
    expect(normalizeMakingChargeMode('nonsense')).toBe('percentage')
    expect(normalizeMakingChargeMode(null)).toBe('percentage')
    expect(normalizeMakingChargeMode('per_gram')).toBe('per_gram')
  })
})
