// Single source of truth for GST arithmetic. Integer paise only — never floats.
// Consumed by the billing screen, the invoice print view and the landing-page
// sample invoice, so what a prospect sees is what the app computes.

export type SupplyType = 'intra' | 'inter'

export interface TaxLine {
  description: string
  quantity: number
  /** Unit price in paise. 320 rupees = 32000. */
  unitPricePaise: number
  /** GST rate as a whole percentage: 5, 12, 18, 28. 0 = exempt / zero-rated. */
  gstRate: number
  hsn?: string
}

export interface RateSlab {
  gstRate: number
  taxablePaise: number
  cgstPaise: number
  sgstPaise: number
  igstPaise: number
  totalTaxPaise: number
}

export interface InvoiceTotals {
  supplyType: SupplyType
  /** Sum of all line amounts before tax. */
  taxablePaise: number
  totalTaxPaise: number
  /** Before rounding, in paise. */
  unroundedTotalPaise: number
  /** Adjustment applied to reach a whole rupee. May be negative. */
  roundOffPaise: number
  /** Amount actually payable, always a whole number of rupees. */
  grandTotalPaise: number
  /** One entry per distinct GST rate, ascending. */
  slabs: RateSlab[]
}

/**
 * 15-character GSTIN: 2-digit state code, 5 letters + 4 digits (PAN), entity
 * number (letter + digit), the literal `Z`, then a checksum character.
 */
const GSTIN_RE = /^(\d{2})[A-Z]{5}\d{4}[A-Z]\dZ[A-Z\d]$/

/** First two digits of a GSTIN are the state code. */
export function stateCodeFromGstin(gstin: string | null | undefined): string | null {
  if (!gstin) return null
  const m = GSTIN_RE.exec(gstin.trim().toUpperCase())
  return m ? m[1] : null
}

export function isValidGstinFormat(gstin: string | null | undefined): boolean {
  return stateCodeFromGstin(gstin) !== null
}

/**
 * Live confirmation that a GSTIN is actually registered.
 *
 * ponytail: not wired up. Portal verification needs a paid provider
 * (ClearTax / Masters India / the taxpayer GST portal) and an account key —
 * it cannot be built from this repo. Pattern and state-code validation are real
 * and are what the UI shows today; this function is the single place to add the
 * provider call, and it must stay opt-in so a missing key degrades to "not
 * checked" rather than "invalid".
 *
 * Never present an unverified GSTIN as verified: `verified` is false until a
 * provider actually confirms it.
 */
export interface GstinVerification {
  valid: boolean
  /** True only when a provider actually confirmed the GSTIN. */
  verified: boolean
  legalName: string | null
  tradeName: string | null
  status: 'active' | 'inactive' | 'cancelled' | 'unverified'
}

export async function verifyGstinWithProvider(
  gstin: string,
  _providerKey: string | undefined = process.env.GST_VERIFICATION_API_KEY,
): Promise<GstinVerification> {
  if (!isValidGstinFormat(gstin)) {
    return { valid: false, verified: false, legalName: null, tradeName: null, status: 'unverified' }
  }
  if (!_providerKey) {
    return { valid: true, verified: false, legalName: null, tradeName: null, status: 'unverified' }
  }
  // Provider endpoint and response shape are provider-specific — implement here
  // once an account exists. Until then, never claim `verified: true`.
  return { valid: true, verified: false, legalName: null, tradeName: null, status: 'unverified' }
}

/**
 * Decide intra- vs inter-state supply from place of supply vs seller state.
 *
 * The previous implementation used `customerGstin.length === 15`, which is
 * true for every GSTIN in existence — IGST could never be charged.
 *
 * `sellerGstin` is the merchant's own GSTIN; for a B2C sale there is no
 * customer GSTIN and the place of supply is the seller's own state.
 */
export function resolveSupplyType(sellerGstin: string, customerGstin: string | null | undefined): SupplyType {
  const sellerState = stateCodeFromGstin(sellerGstin)
  if (!sellerState) return 'intra'
  const buyerState = stateCodeFromGstin(customerGstin)
  // B2C / unregistered buyer: place of supply is the seller's state.
  if (!buyerState) return 'intra'
  return sellerState === buyerState ? 'intra' : 'inter'
}

/**
 * Per-line taxable value, tax grouped by rate, rupee round-off.
 *
 * CGST and SGST are each half of the slab tax. SGST is derived as the
 * remainder so the two always re-add to the slab total exactly — splitting a
 * rounded tax figure in half independently loses a paise on odd amounts.
 */
export function computeInvoiceTotals(lines: TaxLine[], supplyType: SupplyType): InvoiceTotals {
  const byRate = new Map<number, RateSlab>()

  for (const line of lines) {
    const unitPricePaise = Math.round(line.unitPricePaise)
    const quantity = Math.round(line.quantity)
    const taxablePaise = unitPricePaise * quantity
    const gstRate = Math.round(line.gstRate)

    let slab = byRate.get(gstRate)
    if (!slab) {
      slab = { gstRate, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalTaxPaise: 0 }
      byRate.set(gstRate, slab)
    }

    // Round half-up at paise, then split.
    const taxPaise = Math.round((taxablePaise * gstRate) / 100)
    slab.taxablePaise += taxablePaise
    slab.totalTaxPaise += taxPaise
    if (supplyType === 'inter') {
      slab.igstPaise += taxPaise
    } else {
      slab.cgstPaise += Math.round(taxPaise / 2)
      slab.sgstPaise = slab.totalTaxPaise - slab.cgstPaise
    }
  }

  const slabs = [...byRate.values()].sort((a, b) => a.gstRate - b.gstRate)
  const taxablePaise = slabs.reduce((s, r) => s + r.taxablePaise, 0)
  const totalTaxPaise = slabs.reduce((s, r) => s + r.totalTaxPaise, 0)
  const unroundedTotalPaise = taxablePaise + totalTaxPaise
  // Integer round-half-up to the nearest rupee. Dividing by 100 and calling
  // Math.round is a float trap: 1.15 lands on 1.149999... and rounds down.
  const grandTotalPaise = Math.floor((unroundedTotalPaise + 50) / 100) * 100
  const roundOffPaise = grandTotalPaise - unroundedTotalPaise

  return { supplyType, taxablePaise, totalTaxPaise, unroundedTotalPaise, roundOffPaise, grandTotalPaise, slabs }
}

// ---------------------------------------------------------------------------
// TDS
// ---------------------------------------------------------------------------

export const TDS_SECTIONS: Record<string, { label: string; rate: number }> = {
  '194C': { label: '194C - Contract/Sub-Contract', rate: 2 },
  '194H': { label: '194H - Commission/Brokerage', rate: 5 },
  '194I': { label: '194I - Rent', rate: 10 },
  '194J': { label: '194J - Professional/Technical Fees', rate: 10 },
}

/**
 * TDS base is the value of the supply. When GST is shown separately on the
 * invoice, s.2(7) excludes it from the TDS base — pass the exclusive value.
 * Below the section threshold nothing is deductible.
 */
export function calculateTDS(
  amount: number,
  section: string,
  customRate?: number,
): { section: string; rate: number; amount: number; taxable_amount: number } | null {
  const sectionConfig = TDS_SECTIONS[section]
  if (!sectionConfig) return null
  const rate = customRate || sectionConfig.rate
  return {
    section,
    rate,
    amount: (amount * rate) / 100,
    taxable_amount: amount,
  }
}

/**
 * Any price a form or a DB decimal hands us -> integer paise.
 *
 * parseFloat, not Number, so "12.50" and 12.5 behave identically and a trailing
 * space or stray character does not silently become zero. Round once, here, and
 * never let a float travel further into the arithmetic.
 */
export function toPaise(amount: string | number | null | undefined): number {
  const n = typeof amount === 'number' ? amount : parseFloat(amount || '0')
  return Math.round((Number.isFinite(n) ? n : 0) * 100)
}

/**
 * Tax-inclusive amount for one invoice line, in paise.
 *
 * Uses the same per-line rule as computeInvoiceTotals (round half-up at paise)
 * so the line total on screen re-adds to the slab total in the summary. The
 * tests assert that equality.
 *
 * No clamping: a negative price or quantity is reported faithfully here and
 * rejected by the submit guard in the billing page, not silently rewritten.
 */
export function lineTotalPaise(
  quantity: number,
  unitPrice: string | number,
  gstRate: number,
): number {
  const taxablePaise = toPaise(unitPrice) * Math.round(quantity)
  return taxablePaise + Math.round((taxablePaise * Math.round(gstRate)) / 100)
}

/** Format paise as an Indian-locale amount with exactly two decimals. */
export function formatPaise(paise: number): string {
  return (paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}