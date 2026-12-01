// Gold purity tracking (KAN-119).
//
// Purity is the one number every gold price depends on: a gram of 22K is not a
// gram of 24K, and the shop quotes what the customer actually buys. The
// factors below are the BIS fineness values in use (22K = 916 per mille).

export const PURITY_BY_KARAT: Record<string, number> = {
  '24K': 0.999,
  '22K': 0.916,
  '18K': 0.75,
  '14K': 0.585,
}

export const KARAT_OPTIONS = Object.keys(PURITY_BY_KARAT)

/** A BIS hallmark HUID is six digits. */
const HUID_RE = /^\d{6}$/

/**
 * Read a purity from whatever the shop has written down.
 *
 * Accepts '22K', '91.6%', '916' (per mille fineness), '91.6', '0.916' and a
 * plain number. Returns the factor (0.916) or null when it cannot be read.
 */
export function parsePurity(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null

  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return null
    const factor = input > 1 ? input / 100 : input
    return factor > 1 ? null : round3(factor)
  }

  const raw = input.trim().toUpperCase()
  if (!raw) return null

  const karat = PURITY_BY_KARAT[raw]
  if (karat !== undefined) return karat

  const perMille = /^(\d{3})$/.exec(raw)
  if (perMille) {
    const factor = Number(perMille[1]) / 1000
    return factor > 0 && factor <= 1 ? factor : null
  }

  const percent = /^(\d+(?:\.\d+)?)%$/.exec(raw)
  if (percent) {
    const factor = Number(percent[1]) / 100
    return factor > 0 && factor <= 1 ? round3(factor) : null
  }

  const number = /^(\d+(?:\.\d+)?)$/.exec(raw)
  if (number) {
    const value = Number(number[1])
    if (value <= 0) return null
    const factor = value > 1 ? value / 100 : value
    return factor > 0 && factor <= 1 ? round3(factor) : null
  }

  return null
}

export function isValidPurity(input: string | number | null | undefined): boolean {
  return parsePurity(input) !== null
}

/** The karat label for a factor, or null when it is not a standard one. */
export function purityToKarat(factor: number | null | undefined): string | null {
  if (factor === null || factor === undefined) return null
  for (const [karat, value] of Object.entries(PURITY_BY_KARAT)) {
    if (Math.abs(value - factor) < 0.0005) return karat
  }
  return null
}

export function formatPurity(factor: number | null | undefined): string {
  if (factor === null || factor === undefined) return '—'
  return `${(factor * 100).toFixed(1)}%`
}

/**
 * Pure gold in a piece: weight multiplied by the purity factor.
 * Grams, three decimals — that is the precision a hallmarked piece carries.
 */
export function pureGoldGrams(
  weightGrams: number,
  purity: string | number | null | undefined,
): number {
  const factor = parsePurity(purity)
  if (!factor || !Number.isFinite(weightGrams) || weightGrams <= 0) return 0
  return round3(weightGrams * factor)
}

/**
 * The rate that applies to a piece of this purity.
 *
 * The shop's rate is quoted for pure (24K) gold; a 22K piece is worth the
 * pure rate times its fineness.
 */
export function rateForPurity(rate24k: number, purity: string | number | null | undefined): number {
  const factor = parsePurity(purity)
  if (!factor || !Number.isFinite(rate24k) || rate24k <= 0) return 0
  return round3(rate24k * factor)
}

export interface HallmarkCheck {
  valid: boolean
  reason: string | null
}

/** A hallmark is the HUID number plus the purity mark; only the number is checked here. */
export function validateHallmarkNumber(huid: string | null | undefined): HallmarkCheck {
  const raw = (huid ?? '').trim()
  if (!raw) return { valid: false, reason: 'Hallmark number is missing' }
  if (!/^\d+$/.test(raw)) return { valid: false, reason: 'Hallmark number must be digits only' }
  if (!HUID_RE.test(raw)) return { valid: false, reason: 'Hallmark number must be 6 digits' }
  return { valid: true, reason: null }
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}
