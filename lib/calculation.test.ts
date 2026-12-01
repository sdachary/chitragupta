// Gold weight and price (KAN-118).
import { describe, it, expect } from 'vitest'
import { calculateGoldPrice, getGoldRate, priceProduct } from './calculation'
import { createFakeDb } from '../tests/helpers/fake-db'

describe('calculateGoldPrice', () => {
  it('prices the gold, adds making charge and GST', () => {
    // ₹9000/gram pure gold, 10 g of 22K = 9.16 g fine = ₹82440
    const price = calculateGoldPrice({
      weightGrams: 10,
      purity: '22K',
      ratePerGram: 9000,
      makingChargePaise: 500000,
      gstRate: 3,
    })

    expect(price.pureGoldGrams).toBe(9.16)
    expect(price.goldValuePaise).toBe(8244000)
    expect(price.makingChargePaise).toBe(500000)
    expect(price.subtotalPaise).toBe(8744000)
    expect(price.gstPaise).toBe(262320)
    expect(price.totalPaise).toBe(9006320)
    expect(price.karat).toBe('22K')
  })

  it('prices a 24K piece at the full rate', () => {
    const price = calculateGoldPrice({ weightGrams: 5, purity: '24K', ratePerGram: 9000 })
    expect(price.goldValuePaise).toBe(4495500)
    // 24K is 999 per mille, so 5 g is 4.995 g of fine gold
    expect(price.pureGoldGrams).toBe(4.995)
  })

  it('is zero for an empty piece', () => {
    const price = calculateGoldPrice({ weightGrams: 0, purity: '22K', ratePerGram: 9000 })
    expect(price.goldValuePaise).toBe(0)
    expect(price.totalPaise).toBe(0)
  })
})

describe('getGoldRate', () => {
  it('reads the latest city rate', async () => {
    const db = createFakeDb({
      city_rates: [
        {
          id: 'r1',
          workspace_id: 'w1',
          city_name: 'Bhubaneswar',
          gold_24k: 9200,
          gold_22k: 8427,
          silver: 105,
          updated_at: '2026-12-01T00:00:00.000Z',
        },
      ],
    })

    const rate = await getGoldRate(db as never, { workspaceId: 'w1' })
    expect(rate).toEqual({
      city: 'Bhubaneswar',
      gold24k: 9200,
      gold22k: 8427,
      silver: 105,
      updatedAt: '2026-12-01T00:00:00.000Z',
    })
  })

  it('returns null when the workspace has no rate', async () => {
    const db = createFakeDb({ city_rates: [] })
    expect(await getGoldRate(db as never, { workspaceId: 'w1' })).toBeNull()
  })
})

describe('priceProduct', () => {
  it('prices a catalogue product from its weight, purity and making charge', async () => {
    const db = createFakeDb({
      products: [
        {
          id: 'p1',
          workspace_id: 'w1',
          name: '22K Ring',
          weight_grams: 10,
          purity: '22K',
          gst_percentage: 3,
          making_charge_mode: 'percentage',
          making_charge_value: 0,
          making_charge_percent: 10,
          making_charge_discount_percent: 0,
        },
      ],
      city_rates: [
        {
          id: 'r1',
          workspace_id: 'w1',
          city_name: 'Bhubaneswar',
          gold_24k: 9000,
          gold_22k: 8244,
          silver: 100,
          updated_at: '2026-12-01T00:00:00.000Z',
        },
      ],
    })

    const priced = await priceProduct(db as never, { workspaceId: 'w1', productId: 'p1' })
    expect(priced).not.toBeNull()
    // 10 g of 22K at ₹9000/g = ₹82440 gold, + 10% making = ₹90684, + 3% GST
    expect(priced?.goldValuePaise).toBe(8244000)
    expect(priced?.makingChargePaise).toBe(824400)
    expect(priced?.subtotalPaise).toBe(9068400)
    expect(priced?.totalPaise).toBe(9340452)
  })

  it('returns null for a product that is not there', async () => {
    const db = createFakeDb({ products: [] })
    expect(await priceProduct(db as never, { workspaceId: 'w1', productId: 'nope' })).toBeNull()
  })
})
