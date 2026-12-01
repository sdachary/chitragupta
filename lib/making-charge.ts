// Making charges (KAN-120).
//
// Making charge is the labour the shop adds on top of the gold: a flat amount
// per item, a rate per gram, or a percent of the gold value. A discount on the
// making charge is common in the trade ("free making" campaigns), so it is a
// first-class part of the calculation rather than a rounding trick.
//
// Money is paise, like the rest of chitragupta.

import { toPaise } from './gst'
import type { DbClient } from './commission'

export type MakingChargeMode = 'per_gram' | 'per_item' | 'percentage'

export interface MakingChargeConfig {
  mode: MakingChargeMode
  /** Rupees per gram (per_gram) or per item (per_item). */
  value?: number
  /** Percent of the gold value (percentage mode). */
  percent?: number
  /** Percent taken off the making charge. */
  discountPercent?: number
}

export interface MakingChargeInput extends MakingChargeConfig {
  weightGrams?: number
  /** The gold value the percentage is taken from. */
  goldValuePaise?: number
}

export interface MakingChargeResult {
  /** Before discount. */
  grossPaise: number
  discountPaise: number
  /** What the customer pays for making. */
  makingChargePaise: number
}

/** Anything that is not one of the three modes is treated as 'percentage'. */
export function normalizeMakingChargeMode(mode: string | null | undefined): MakingChargeMode {
  if (mode === 'per_gram' || mode === 'per_item' || mode === 'percentage') return mode
  return 'percentage'
}

export function calculateMakingCharge(input: MakingChargeInput): MakingChargeResult {
  const mode = normalizeMakingChargeMode(input.mode)
  let grossPaise = 0

  if (mode === 'per_gram') {
    const weight = Number(input.weightGrams ?? 0)
    if (Number.isFinite(weight) && weight > 0) {
      grossPaise = Math.round(toPaise(input.value ?? 0) * weight)
    }
  } else if (mode === 'per_item') {
    grossPaise = toPaise(input.value ?? 0)
  } else {
    const goldValuePaise = Math.round(input.goldValuePaise ?? 0)
    const percent = Number(input.percent ?? 0) || 0
    grossPaise = Math.round((goldValuePaise * percent) / 100)
  }

  grossPaise = Math.max(0, grossPaise)

  const discountPercent = Number(input.discountPercent ?? 0) || 0
  const discountPaise = Math.min(grossPaise, Math.round((grossPaise * discountPercent) / 100))

  return { grossPaise, discountPaise, makingChargePaise: grossPaise - discountPaise }
}

/**
 * The making-charge configuration stored on a product row.
 * Products created before the columns existed come back with no making charge.
 */
export async function getMakingChargeConfig(
  db: DbClient,
  { productId }: { productId: string },
): Promise<MakingChargeConfig> {
  const { data, error } = await db
    .from('products')
    .select('making_charge_mode, making_charge_value, making_charge_percent, making_charge_discount_percent')
    .eq('id', productId)
    .maybeSingle()
  if (error) throw new Error(`[making-charge] failed to load product ${productId}: ${error.message}`)
  if (!data) return { mode: 'percentage', value: 0, percent: 0, discountPercent: 0 }

  return {
    mode: normalizeMakingChargeMode(data.making_charge_mode as string | null),
    value: Number(data.making_charge_value ?? 0),
    percent: Number(data.making_charge_percent ?? 0),
    discountPercent: Number(data.making_charge_discount_percent ?? 0),
  }
}
