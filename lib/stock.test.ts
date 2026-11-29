// ponytail: variant and batch picking is the part of this feature a merchant can
// silently get wrong (selling the wrong lot, billing the wrong price). Keep the
// expectations here rather than eyeballing the screen.
import { describe, it, expect } from 'vitest'
import {
  buildStockOptions,
  pickFefoBatch,
  batchesForOption,
  isExpired,
  optionLabel,
  variantLabel,
  todayIso,
  type StockBatchRow,
  type StockItemRow,
  type StockVariantRow,
} from './stock'
import { lineTotalPaise, toPaise, computeInvoiceTotals, type TaxLine } from './gst'

const TODAY = '2026-10-04'

const batch = (over: Partial<StockBatchRow> = {}): StockBatchRow => ({
  id: over.id ?? 'b1',
  stock_id: 's1',
  variant_id: null,
  batch_no: 'B1',
  quantity: 10,
  expiry_date: '2026-12-31',
  ...over,
})

describe('buildStockOptions — variants are optional', () => {
  const item = (over: Partial<StockItemRow> = {}): StockItemRow => ({
    id: 's1',
    item_name: 'Cotton Shirt',
    quantity: 10,
    selling_price: 500,
    ...over,
  })
  const variant = (over: Partial<StockVariantRow> = {}): StockVariantRow => ({
    id: 'v1',
    stock_id: 's1',
    variant_name: 'Blue / L',
    quantity: 4,
    selling_price: 550,
    ...over,
  })

  // THE regression this feature could have caused: an untouched merchant must
  // see exactly the item list they saw before.
  it('leaves a merchant with no variants unchanged', () => {
    const options = buildStockOptions([item()], [])
    expect(options).toEqual([
      {
        key: 's1',
        stock_id: 's1',
        item_name: 'Cotton Shirt',
        label: 'Cotton Shirt',
        hsn_code: null,
        unit: null,
        selling_price: 500,
        quantity: 10,
      },
    ])
  })

  it('replaces the parent row with its variants once variants exist', () => {
    const options = buildStockOptions([item()], [
      variant(),
      variant({ id: 'v2', variant_name: 'Red / M', quantity: 6, selling_price: 520 }),
    ])
    expect(options.map(o => o.label)).toEqual(['Cotton Shirt — Blue / L', 'Cotton Shirt — Red / M'])
    expect(options.every(o => o.item_name === 'Cotton Shirt')).toBe(true)
    expect(options.map(o => o.variant_id)).toEqual(['v1', 'v2'])
  })

  it('keeps each variant on its own price and quantity', () => {
    const [blue] = buildStockOptions([item()], [variant()])
    expect(blue.selling_price).toBe(550)
    expect(blue.quantity).toBe(4)
  })

  it('mixes plain and variant-bearing items in one list', () => {
    const options = buildStockOptions(
      [item(), item({ id: 's2', item_name: 'Notebook' })],
      [variant()],
    )
    expect(options.map(o => o.label)).toEqual(['Cotton Shirt — Blue / L', 'Notebook'])
  })
})

describe('labels — what the invoice prints', () => {
  it('composes item and variant', () => {
    expect(optionLabel('Cotton Shirt', 'Blue / L')).toBe('Cotton Shirt — Blue / L')
  })

  it('leaves a plain item label untouched', () => {
    expect(optionLabel('Notebook', null)).toBe('Notebook')
    expect(optionLabel('Notebook', '   ')).toBe('Notebook')
  })

  it('trims the stored variant label', () => {
    expect(variantLabel('  Blue / L ')).toBe('Blue / L')
  })
})

describe('pickFefoBatch — earliest expiry first', () => {
  it('picks the earliest-expiring batch that covers the line', () => {
    const chosen = pickFefoBatch(
      [batch({ id: 'late', expiry_date: '2027-06-30' }), batch({ id: 'soon', expiry_date: '2026-11-30' })],
      { today: TODAY, quantity: 1 },
    )
    expect(chosen?.id).toBe('soon')
  })

  it('never picks an expired batch', () => {
    const chosen = pickFefoBatch(
      [batch({ id: 'gone', expiry_date: '2026-09-30' }), batch({ id: 'ok', expiry_date: '2026-10-04' })],
      { today: TODAY, quantity: 1 },
    )
    // Expiry is inclusive: a batch expiring today is still sellable today.
    expect(chosen?.id).toBe('ok')
  })

  it('skips batches too small for the whole line and never splits', () => {
    const chosen = pickFefoBatch(
      [batch({ id: 'small', quantity: 5, expiry_date: '2026-11-01' }), batch({ id: 'big', quantity: 6, expiry_date: '2026-12-01' })],
      { today: TODAY, quantity: 8 },
    )
    expect(chosen).toBeNull()
    expect(pickFefoBatch(
      [batch({ id: 'small', quantity: 5, expiry_date: '2026-11-01' }), batch({ id: 'big', quantity: 6, expiry_date: '2026-12-01' })],
      { today: TODAY, quantity: 6 },
    )?.id).toBe('big')
  })

  it('uses a non-expiring batch only after every dated one', () => {
    const chosen = pickFefoBatch(
      [batch({ id: 'forever', expiry_date: null }), batch({ id: 'dated', expiry_date: '2027-01-01' })],
      { today: TODAY, quantity: 1 },
    )
    expect(chosen?.id).toBe('dated')
  })

  it('breaks same-expiry ties by batch number so the pick is stable', () => {
    const chosen = pickFefoBatch(
      [batch({ id: 'b2', batch_no: 'B2' }), batch({ id: 'b1', batch_no: 'B1' })],
      { today: TODAY, quantity: 1 },
    )
    expect(chosen?.id).toBe('b1')
  })

  it('returns nothing for a zero or negative line', () => {
    expect(pickFefoBatch([batch()], { today: TODAY, quantity: 0 })).toBeNull()
    expect(pickFefoBatch([batch()], { today: TODAY, quantity: -3 })).toBeNull()
  })
})

describe('batchesForOption — variant beats item-level lots', () => {
  const options = buildStockOptions(
    [{ id: 's1', item_name: 'Shirt', quantity: 10, selling_price: 500 }],
    [{ id: 'v1', stock_id: 's1', variant_name: 'Blue / L', quantity: 4, selling_price: 550 }],
  )

  // A variant line may draw on the item's own lots too: a merchant who tracks
  // expiry at item level only still needs those lots to be sellable.
  it('offers both the variant lots and the item lots to a variant line', () => {
    const lots = [
      batch({ id: 'itemLot', stock_id: 's1', variant_id: null, expiry_date: '2026-11-01' }),
      batch({ id: 'variantLot', stock_id: 's1', variant_id: 'v1', expiry_date: '2026-12-01' }),
      batch({ id: 'otherVariantLot', stock_id: 's1', variant_id: 'v2', expiry_date: '2026-10-01' }),
    ]
    expect(batchesForOption(lots, options[0]).map(b => b.id).sort())
      .toEqual(['itemLot', 'variantLot'])
  })

  it('does not offer a plain line another variant lots', () => {
    const lots = [
      batch({ id: 'itemLot', stock_id: 's1', variant_id: null }),
      batch({ id: 'variantLot', stock_id: 's1', variant_id: 'v1' }),
    ]
    expect(batchesForOption(lots, {
      key: 's1', stock_id: 's1', item_name: 'Shirt', label: 'Shirt', selling_price: 500, quantity: 10,
    }).map(b => b.id)).toEqual(['itemLot'])
  })
})

describe('batchesForOption', () => {
  it('scopes batches to the item for a plain line', () => {
    const options = buildStockOptions(
      [{ id: 's1', item_name: 'Shirt', quantity: 10, selling_price: 500 }],
      [],
    )
    const batches = [
      batch({ id: 'itemBatch', stock_id: 's1', variant_id: null }),
      batch({ id: 'variantBatch', stock_id: 's1', variant_id: 'v1' }),
    ]
    expect(batchesForOption(batches, options[0]).map(b => b.id)).toEqual(['itemBatch'])
  })
})

describe('FEFO against variant lots', () => {
  // The exact set a variant line can sell: the variant's own lots plus the
  // item-level lots, never another variant's.
  const options = buildStockOptions(
    [{ id: 's1', item_name: 'Shirt', quantity: 10, selling_price: 500 }],
    [
      { id: 'v1', stock_id: 's1', variant_name: 'Blue / L', quantity: 4, selling_price: 550 },
      { id: 'v2', stock_id: 's1', variant_name: 'Red / M', quantity: 4, selling_price: 550 },
    ],
  )
  const lots = [
    batch({ id: 'itemLot', stock_id: 's1', variant_id: null, expiry_date: '2026-12-31', quantity: 10 }),
    batch({ id: 'v1Lot', stock_id: 's1', variant_id: 'v1', expiry_date: '2026-11-30', quantity: 10 }),
    batch({ id: 'v2Lot', stock_id: 's1', variant_id: 'v2', expiry_date: '2026-10-10', quantity: 10 }),
  ]

  it('sells the Blue/L line out of the Blue/L lot, not the sooner Red/M one', () => {
    const sellable = batchesForOption(lots, options[0])
    expect(sellable.map(b => b.id).sort()).toEqual(['itemLot', 'v1Lot'])
    expect(pickFefoBatch(sellable, { today: TODAY, quantity: 1 })?.id).toBe('v1Lot')
  })

  it('falls back to the item-level lot when the variant lot is short', () => {
    const short = lots.map(b => (b.id === 'v1Lot' ? { ...b, quantity: 1 } : b))
    const chosen = pickFefoBatch(batchesForOption(short, options[0]), { today: TODAY, quantity: 3 })
    expect(chosen?.id).toBe('itemLot')
  })
})

describe('expiry helpers', () => {
  it('treats today as the last sellable day and tomorrow as too late', () => {
    expect(isExpired(batch({ expiry_date: TODAY }), TODAY)).toBe(false)
    expect(isExpired(batch({ expiry_date: '2026-10-05' }), TODAY)).toBe(false)
    expect(isExpired(batch({ expiry_date: '2026-10-03' }), TODAY)).toBe(true)
    expect(isExpired(batch({ expiry_date: null }), TODAY)).toBe(false)
  })

  it('formats a local ISO date', () => {
    expect(todayIso(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
})

describe('money — variant price to paise', () => {
  it('converts a rupee string to paise without float drift', () => {
    expect(toPaise('12.50')).toBe(1250)
    expect(toPaise(12.5)).toBe(1250)
    expect(toPaise('')).toBe(0)
    expect(toPaise(null)).toBe(0)
    // 1.15 is the classic float trap: 1.15 * 100 === 114.99999999999999
    expect(toPaise('1.15')).toBe(115)
  })

  it('rounds the tax at paise, half up', () => {
    // 3 paise taxable at 18% is 0.54 paise of tax -> 1 paise.
    expect(lineTotalPaise(3, '0.01', 18)).toBe(4)
    // 5 paise taxable at 18% is 0.9 -> 1 paise.
    expect(lineTotalPaise(1, '0.05', 18)).toBe(6)
  })

  it('bills a variant at its own price', () => {
    // "Blue / L" at 550.00 x 3, 5% GST -> 165000 taxable + 8250 tax.
    expect(lineTotalPaise(3, 550, 5)).toBe(173250)
  })

  it('re-adds to computeInvoiceTotals exactly, per line and in total', () => {
    const lines: TaxLine[] = [
      { description: 'Cotton Shirt — Blue / L', quantity: 3, unitPricePaise: 55000, gstRate: 5 },
      { description: 'Notebook', quantity: 2, unitPricePaise: 4000, gstRate: 12 },
    ]
    const totals = computeInvoiceTotals(lines, 'intra')
    const perLine = lines.reduce(
      (sum, l) => sum + lineTotalPaise(l.quantity, l.unitPricePaise / 100, l.gstRate),
      0,
    )
    expect(perLine).toBe(totals.unroundedTotalPaise)
  })

  it('handles a zero line without inventing a fraction of a rupee', () => {
    expect(lineTotalPaise(0, 550, 18)).toBe(0)
    expect(lineTotalPaise(1, 0, 18)).toBe(0)
  })

  it('reports a negative line faithfully instead of clamping it', () => {
    // Guarded by the submit validation in the billing page, not here.
    expect(lineTotalPaise(3, -10, 0)).toBe(-3000)
  })
})
