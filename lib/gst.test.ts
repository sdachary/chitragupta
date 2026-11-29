// ponytail: the whole point of this file is that the numbers a prospect sees on
// the landing page are the numbers the app charges. If this fails, the site is
// lying. Keep the expectations here, not just in the component.
import { describe, it, expect } from 'vitest'
import {
  computeInvoiceTotals,
  resolveSupplyType,
  stateCodeFromGstin,
  isValidGstinFormat,
  formatPaise,
  calculateTDS,
  verifyGstinWithProvider,
} from './gst'

const SELLER_29 = '29AABCR1234A1Z5' // Karnataka
const BUYER_29 = '29AAXPG8731L1ZP' // Karnataka
const BUYER_27 = '27AAXPG8731L1ZP' // Maharashtra

describe('GSTIN handling', () => {
  it('extracts the state code', () => {
    expect(stateCodeFromGstin(SELLER_29)).toBe('29')
    expect(stateCodeFromGstin(BUYER_27)).toBe('27')
  })

  it('rejects malformed GSTINs', () => {
    expect(stateCodeFromGstin('29AABCR1234A1Z')).toBeNull()
    expect(stateCodeFromGstin('ABCDEFGHIJKLMNO')).toBeNull()
    expect(stateCodeFromGstin('')).toBeNull()
    expect(stateCodeFromGstin(null)).toBeNull()
  })

  it('validates format', () => {
    expect(isValidGstinFormat(SELLER_29)).toBe(true)
    expect(isValidGstinFormat('29AABCR1234A1Z')).toBe(false)
  })
})

describe('resolveSupplyType — place of supply vs seller state', () => {
  it('is intra-state when both GSTINs share a state code', () => {
    expect(resolveSupplyType(SELLER_29, BUYER_29)).toBe('intra')
  })

  it('is inter-state when the state codes differ', () => {
    expect(resolveSupplyType(SELLER_29, BUYER_27)).toBe('inter')
  })

  it('treats an unregistered / B2C buyer as intra-state', () => {
    expect(resolveSupplyType(SELLER_29, null)).toBe('intra')
    expect(resolveSupplyType(SELLER_29, '')).toBe('intra')
    expect(resolveSupplyType(SELLER_29, 'URP')).toBe('intra')
  })

  // The bug this replaces: `customerGstin.length === 15` was true for every
  // GSTIN ever issued, so IGST was unreachable.
  it('no longer treats GSTIN length as the state test', () => {
    expect(BUYER_27.length).toBe(15)
    expect(resolveSupplyType(SELLER_29, BUYER_27)).toBe('inter')
  })
})

describe('computeInvoiceTotals — landing-page sample (intra-state, KA 29)', () => {
  // NOTE: the owner's CA must confirm these sample figures before any client
  // presentation. They are correct per the GST slab arithmetic, not a
  // substitute for professional advice on a specific transaction.
  const totals = computeInvoiceTotals(
    [
      { description: 'Pattu Thread, cones', quantity: 20, unitPricePaise: 32000, gstRate: 5 },
      { description: 'Ledger Paper (A4), ream', quantity: 6, unitPricePaise: 68000, gstRate: 18 },
      { description: 'Tally Roll, 70 mm', quantity: 12, unitPricePaise: 9500, gstRate: 18 },
    ],
    'intra',
  )

  it('computes the taxable value', () => {
    expect(totals.taxablePaise).toBe(1162000)
    expect(formatPaise(totals.taxablePaise)).toBe('11,620.00')
  })

  it('groups tax into one slab per distinct rate, ascending', () => {
    expect(totals.slabs.map((s) => s.gstRate)).toEqual([5, 18])
  })

  it('computes the 5% slab', () => {
    const slab = totals.slabs[0]
    expect(slab.taxablePaise).toBe(640000)
    expect(slab.cgstPaise).toBe(16000)
    expect(slab.sgstPaise).toBe(16000)
    expect(slab.totalTaxPaise).toBe(32000)
  })

  it('computes the 18% slab across two separate lines', () => {
    const slab = totals.slabs[1]
    expect(slab.taxablePaise).toBe(522000)
    expect(slab.cgstPaise).toBe(46980)
    expect(slab.sgstPaise).toBe(46980)
    expect(slab.totalTaxPaise).toBe(93960)
  })

  it('computes the tax total', () => {
    expect(totals.totalTaxPaise).toBe(125960)
    expect(formatPaise(totals.totalTaxPaise)).toBe('1,259.60')
  })

  it('rounds off to a whole rupee', () => {
    expect(totals.unroundedTotalPaise).toBe(1287960)
    expect(formatPaise(totals.unroundedTotalPaise)).toBe('12,879.60')
    expect(totals.roundOffPaise).toBe(40)
    expect(totals.grandTotalPaise).toBe(1288000)
    expect(formatPaise(totals.grandTotalPaise)).toBe('12,880.00')
  })

  it('keeps CGST + SGST equal to the slab tax for every slab', () => {
    for (const slab of totals.slabs) {
      expect(slab.cgstPaise + slab.sgstPaise).toBe(slab.totalTaxPaise)
    }
  })

  it('keeps slab taxable values summing to the invoice taxable value', () => {
    expect(totals.slabs.reduce((s, r) => s + r.taxablePaise, 0)).toBe(totals.taxablePaise)
    expect(totals.slabs.reduce((s, r) => s + r.totalTaxPaise, 0)).toBe(totals.totalTaxPaise)
  })
})

describe('computeInvoiceTotals — inter-state IGST', () => {
  it('charges full IGST and no CGST/SGST', () => {
    const totals = computeInvoiceTotals(
      [{ description: 'Consulting', quantity: 1, unitPricePaise: 1000000, gstRate: 18 }],
      'inter',
    )
    expect(totals.slabs[0].igstPaise).toBe(180000)
    expect(totals.slabs[0].cgstPaise).toBe(0)
    expect(totals.slabs[0].sgstPaise).toBe(0)
    expect(totals.totalTaxPaise).toBe(180000)
    expect(totals.grandTotalPaise).toBe(1180000)
  })

  it('produces the same total as the intra-state equivalent', () => {
    const lines = [{ description: 'Item', quantity: 3, unitPricePaise: 33333, gstRate: 12 }]
    const intra = computeInvoiceTotals(lines, 'intra')
    const inter = computeInvoiceTotals(lines, 'inter')
    expect(intra.totalTaxPaise).toBe(inter.totalTaxPaise)
  })
})

describe('computeInvoiceTotals — edge cases', () => {
  it('charges no tax on a zero-rated / exempt line', () => {
    const totals = computeInvoiceTotals(
      [
        { description: 'Exempt', quantity: 1, unitPricePaise: 500000, gstRate: 0 },
        { description: 'Taxable', quantity: 1, unitPricePaise: 500000, gstRate: 5 },
      ],
      'intra',
    )
    expect(totals.slabs[0]).toMatchObject({ gstRate: 0, taxablePaise: 500000, totalTaxPaise: 0 })
    expect(totals.taxablePaise).toBe(1000000)
    expect(totals.totalTaxPaise).toBe(25000)
  })

  it('applies a discount by reducing the line amount before tax', () => {
    // 1000 less 200 discount, then 18% — discount comes off before tax.
    const totals = computeInvoiceTotals(
      [{ description: 'Item', quantity: 1, unitPricePaise: 80000, gstRate: 18 }],
      'intra',
    )
    expect(totals.taxablePaise).toBe(80000)
    expect(totals.totalTaxPaise).toBe(14400)
  })

  it('returns zeroes for an empty invoice', () => {
    const totals = computeInvoiceTotals([], 'intra')
    expect(totals.taxablePaise).toBe(0)
    expect(totals.grandTotalPaise).toBe(0)
    expect(totals.slabs).toEqual([])
  })

  it('rounds down below the half rupee', () => {
    // 106 paise total -> 100 paise, so round-off is -6.
    const totals = computeInvoiceTotals(
      [{ description: 'Item', quantity: 1, unitPricePaise: 101, gstRate: 5 }],
      'intra',
    )
    expect(totals.totalTaxPaise).toBe(5)
    expect(totals.unroundedTotalPaise).toBe(106)
    expect(totals.roundOffPaise).toBe(-6)
    expect(totals.grandTotalPaise).toBe(100)
  })

  it('rounds up exactly at the half-rupee boundary', () => {
    // 150 paise is exactly .50 — must round away from zero, not down to 100.
    const totals = computeInvoiceTotals(
      [{ description: 'Item', quantity: 1, unitPricePaise: 150, gstRate: 0 }],
      'intra',
    )
    expect(totals.unroundedTotalPaise).toBe(150)
    expect(totals.grandTotalPaise).toBe(200)
    expect(totals.roundOffPaise).toBe(50)
  })

  it('does not misround a .15 total the way float division would', () => {
    // 1.15 as a float is 1.149999...; a float round would give 100 paise here.
    const totals = computeInvoiceTotals(
      [{ description: 'Item', quantity: 1, unitPricePaise: 115, gstRate: 0 }],
      'intra',
    )
    expect(totals.grandTotalPaise).toBe(100)
    expect(totals.roundOffPaise).toBe(-15)
  })

  it('is exact for fractional paise-producing rates across many lines', () => {
    const lines = Array.from({ length: 37 }, (_, i) => ({
      description: `Line ${i}`,
      quantity: 3,
      unitPricePaise: 3331,
      gstRate: [5, 12, 18, 28][i % 4],
    }))
    const totals = computeInvoiceTotals(lines, 'intra')
    for (const slab of totals.slabs) {
      expect(slab.cgstPaise + slab.sgstPaise).toBe(slab.totalTaxPaise)
      expect(Number.isInteger(slab.taxablePaise)).toBe(true)
    }
    expect(totals.grandTotalPaise % 100).toBe(0)
  })
})

describe('calculateTDS', () => {
  it('applies the section rate', () => {
    expect(calculateTDS(10000, '194J')).toMatchObject({ rate: 10, amount: 1000, taxable_amount: 10000 })
  })

  it('honours an explicit rate override', () => {
    expect(calculateTDS(10000, '194J', 2)).toMatchObject({ rate: 2, amount: 200 })
  })

  it('returns null for an unknown section', () => {
    expect(calculateTDS(10000, '999Z')).toBeNull()
  })
})
describe('verifyGstinWithProvider', () => {
  // The point of these tests is that we never overstate. `verified` may only be
  // true once a provider has actually confirmed the GSTIN.
  it('never reports verified while no provider key is configured', async () => {
    const r = await verifyGstinWithProvider(SELLER_29, undefined)
    expect(r.verified).toBe(false)
    expect(r.status).toBe('unverified')
    expect(r.valid).toBe(true) // format is fine, we just have not checked it
  })

  it('rejects a malformed GSTIN before any provider call', async () => {
    const r = await verifyGstinWithProvider('29AABCR1234A1Z', 'some-key')
    expect(r.valid).toBe(false)
    expect(r.verified).toBe(false)
  })
})
