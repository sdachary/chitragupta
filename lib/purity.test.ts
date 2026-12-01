// Gold purity (KAN-119).
import { describe, it, expect } from 'vitest'
import {
  formatPurity,
  parsePurity,
  pureGoldGrams,
  purityToKarat,
  rateForPurity,
  validateHallmarkNumber,
} from './purity'

describe('parsePurity', () => {
  it('reads the standard karats', () => {
    expect(parsePurity('24K')).toBe(0.999)
    expect(parsePurity('22K')).toBe(0.916)
    expect(parsePurity('18K')).toBe(0.75)
    expect(parsePurity('14K')).toBe(0.585)
  })

  it('reads what a shop actually writes', () => {
    expect(parsePurity('91.6%')).toBe(0.916)
    expect(parsePurity('916')).toBe(0.916)
    expect(parsePurity('91.6')).toBe(0.916)
    expect(parsePurity('0.916')).toBe(0.916)
    expect(parsePurity(0.916)).toBe(0.916)
    expect(parsePurity(91.6)).toBe(0.916)
    expect(parsePurity(' 22k ')).toBe(0.916)
  })

  it('rejects what it cannot read', () => {
    expect(parsePurity('')).toBeNull()
    expect(parsePurity(null)).toBeNull()
    expect(parsePurity(undefined)).toBeNull()
    expect(parsePurity('gold')).toBeNull()
    expect(parsePurity(0)).toBeNull()
    expect(parsePurity(-5)).toBeNull()
  })
})

describe('purity helpers', () => {
  it('names the karat back', () => {
    expect(purityToKarat(0.916)).toBe('22K')
    expect(purityToKarat(0.5)).toBeNull()
    expect(formatPurity(0.916)).toBe('91.6%')
  })

  it('converts a piece to pure gold grams', () => {
    // 10 g of 22K = 9.16 g of fine gold
    expect(pureGoldGrams(10, '22K')).toBe(9.16)
    expect(pureGoldGrams(10, null)).toBe(0)
    expect(pureGoldGrams(0, '22K')).toBe(0)
  })

  it('scales the pure gold rate down to the purity', () => {
    expect(rateForPurity(10000, '22K')).toBe(9160)
    expect(rateForPurity(10000, '24K')).toBe(9990)
    expect(rateForPurity(10000, null)).toBe(0)
  })
})

describe('validateHallmarkNumber', () => {
  it('accepts a six digit HUID', () => {
    expect(validateHallmarkNumber('123456')).toEqual({ valid: true, reason: null })
    expect(validateHallmarkNumber(' 123456 ')).toEqual({ valid: true, reason: null })
  })

  it('rejects anything else', () => {
    expect(validateHallmarkNumber('').valid).toBe(false)
    expect(validateHallmarkNumber(null).valid).toBe(false)
    expect(validateHallmarkNumber('12345').valid).toBe(false)
    expect(validateHallmarkNumber('1234567').valid).toBe(false)
    expect(validateHallmarkNumber('12A456').valid).toBe(false)
  })
})
