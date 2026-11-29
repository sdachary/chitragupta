// ponytail: the low-stock rule shipped as three different hardcoded numbers in
// three different files. The dashboard said <10, the notification bell said <=5,
// and the Stock page said quantity <= min_stock_level. So a merchant who set a
// reorder level of 50 was ignored by two of the three surfaces, and the landing
// page claimed otherwise. These are the cases that produced that.
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_REORDER_LEVEL,
  reorderLevelFor,
  isLowStock,
  lowStockItems,
  lowStockCount,
} from './low-stock'

describe('reorder level', () => {
  it('respects a level the merchant actually set', () => {
    expect(reorderLevelFor({ quantity: 40, min_stock_level: 50 })).toBe(50)
    expect(isLowStock({ quantity: 40, min_stock_level: 50 })).toBe(true)
    expect(isLowStock({ quantity: 60, min_stock_level: 50 })).toBe(false)
  })

  it('falls back to a floor when the level was never set', () => {
    // min_stock_level defaults to 0 in the schema. A strict quantity <= 0
    // matches nothing, which would silently switch alerts off for every
    // merchant who never opened the Stock page.
    expect(reorderLevelFor({ quantity: 3, min_stock_level: 0 })).toBe(DEFAULT_REORDER_LEVEL)
    expect(isLowStock({ quantity: 3, min_stock_level: 0 })).toBe(true)
    expect(isLowStock({ quantity: 20, min_stock_level: 0 })).toBe(false)
  })

  it('treats null and undefined as not set rather than as zero', () => {
    expect(reorderLevelFor({ quantity: 1 })).toBe(DEFAULT_REORDER_LEVEL)
    expect(reorderLevelFor({ quantity: 1, min_stock_level: null })).toBe(DEFAULT_REORDER_LEVEL)
  })

  it('flags an item sitting exactly on its level', () => {
    expect(isLowStock({ quantity: 10, min_stock_level: 10 })).toBe(true)
  })

  it('never flags a negative or non-finite level as unlimited', () => {
    expect(isLowStock({ quantity: 0, min_stock_level: -5 })).toBe(true)
    expect(isLowStock({ quantity: 0, min_stock_level: NaN })).toBe(true)
  })
})

describe('all three surfaces agree', () => {
  it('gives one answer for one dataset', () => {
    const stock = [
      { item_name: 'A', quantity: 40, min_stock_level: 50 }, // low — merchant said 50
      { item_name: 'B', quantity: 2, min_stock_level: 0 }, // low — fallback
      { item_name: 'C', quantity: 400, min_stock_level: 50 }, // fine
      { item_name: 'D', quantity: 9, min_stock_level: 10 }, // low
    ]
    // Before this helper, the dashboard counted 1 (only D), the bell counted 1
    // (only B) and the Stock page counted 2 (A and D). Three different numbers
    // for the same stock on the same screen.
    expect(lowStockCount(stock)).toBe(3)
    // Input order is preserved. The notification query orders by quantity
    // ascending upstream, so the bell still reads lowest-first.
    expect(lowStockItems(stock).map(i => i.item_name)).toEqual(['A', 'B', 'D'])
  })
})
