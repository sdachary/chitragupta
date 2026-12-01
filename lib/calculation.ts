// Gold weight calculation (KAN-118).
//
// The price of a gold piece is (rate x weight x purity) + making charge. The
// rate comes from the city's gold rate table (the folded udhyam `city_rates`),
// the weight and purity from the product, the making charge from the product's
// making-charge configuration.
//
// Money is paise, like the rest of chitragupta: the rate is rupees per gram,
// the result is paise.

import { toPaise } from './gst'
import { parsePurity, pureGoldGrams, purityToKarat } from './purity'
import { calculateMakingCharge, getMakingChargeConfig, type MakingChargeConfig } from './making-charge'
import type { DbClient } from './commission'

export interface GoldRate {
  city: string
  /** Rupees per gram of pure (24K) gold. */
  gold24k: number
  /** Rupees per gram of 22K gold. */
  gold22k: number
  /** Rupees per gram of silver. */
  silver: number
  updatedAt: string | null
}

export interface GoldPriceInput {
  weightGrams: number
  /** '22K', '91.6%', 0.916 — anything parsePurity reads. */
  purity?: string | number | null
  /** Rupees per gram of pure (24K) gold. */
  ratePerGram: number
  makingChargePaise?: number
  /** GST percent on the whole amount. 0 when not supplied. */
  gstRate?: number
}

export interface GoldPriceBreakdown {
  weightGrams: number
  purity: number
  karat: string | null
  pureGoldGrams: number
  goldValuePaise: number
  makingChargePaise: number
  subtotalPaise: number
  gstPaise: number
  totalPaise: number
}

/**
 * The gold value of a piece: rate per gram x weight x purity.
 *
 * The rate is the pure-gold rate, so purity scales it down — the same formula
 * the invoice shows the customer.
 */
export function calculateGoldPrice(input: GoldPriceInput): GoldPriceBreakdown {
  const weightGrams = Number(input.weightGrams ?? 0)
  const purity = parsePurity(input.purity) ?? 1
  const ratePaisePerGram = toPaise(input.ratePerGram)

  const goldValuePaise = Math.max(
    0,
    Math.round(ratePaisePerGram * (weightGrams > 0 ? weightGrams : 0) * purity),
  )
  const makingChargePaise = Math.max(0, Math.round(input.makingChargePaise ?? 0))
  const subtotalPaise = goldValuePaise + makingChargePaise

  const gstRate = Math.round(input.gstRate ?? 0)
  const gstPaise = Math.round((subtotalPaise * gstRate) / 100)

  return {
    weightGrams,
    purity,
    karat: purityToKarat(purity),
    pureGoldGrams: pureGoldGrams(weightGrams, purity),
    goldValuePaise,
    makingChargePaise,
    subtotalPaise,
    gstPaise,
    totalPaise: subtotalPaise + gstPaise,
  }
}

/**
 * The city's gold rate. `city` is optional: without it the most recently
 * updated rate wins.
 */
export async function getGoldRate(
  db: DbClient,
  { workspaceId, city }: { workspaceId: string; city?: string | null },
): Promise<GoldRate | null> {
  let query = db.from('city_rates').select('*').eq('workspace_id', workspaceId)
  if (city) query = query.ilike('city_name', city)

  const { data, error } = await query.order('updated_at', { ascending: false }).limit(1)
  if (error) throw new Error(`[calculation] failed to load gold rate: ${error.message}`)
  const row = (data ?? [])[0]
  if (!row) return null

  return {
    city: row.city_name,
    gold24k: Number(row.gold_24k ?? 0),
    gold22k: Number(row.gold_22k ?? 0),
    silver: Number(row.silver ?? 0),
    updatedAt: row.updated_at ?? null,
  }
}

export interface ProductPriceResult extends GoldPriceBreakdown {
  productId: string
  name: string
  makingCharge: MakingChargeConfig
}

/**
 * Price a catalogue product: its stored weight and purity, the current rate
 * and its making-charge configuration.
 *
 * `ratePerGram` overrides the city rate — that is how a merchant prices a
 * piece at yesterday's rate.
 */
export async function priceProduct(
  db: DbClient,
  params: {
    workspaceId: string
    productId: string
    ratePerGram?: number
    city?: string | null
  },
): Promise<ProductPriceResult | null> {
  const { data: product, error } = await db
    .from('products')
    .select('id, name, weight_grams, purity, gst_percentage')
    .eq('id', params.productId)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) throw new Error(`[calculation] failed to load product ${params.productId}: ${error.message}`)
  if (!product) return null

  const rate = params.ratePerGram
    ? params.ratePerGram
    : (await getGoldRate(db, { workspaceId: params.workspaceId, city: params.city }))?.gold24k ?? 0

  const makingCharge = await getMakingChargeConfig(db, { productId: params.productId })
  const weightGrams = Number(product.weight_grams ?? 0)
  const purity = parsePurity(product.purity)

  // Gold value first: a percentage making charge is a percent of it.
  const goldOnly = calculateGoldPrice({ weightGrams, purity, ratePerGram: rate })
  const making = calculateMakingCharge({
    ...makingCharge,
    weightGrams,
    goldValuePaise: goldOnly.goldValuePaise,
  })

  const priced = calculateGoldPrice({
    weightGrams,
    purity,
    ratePerGram: rate,
    makingChargePaise: making.makingChargePaise,
    gstRate: Number(product.gst_percentage ?? 0),
  })

  return { ...priced, productId: product.id, name: product.name, makingCharge }
}
