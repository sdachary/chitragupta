// Single source of truth for tax arithmetic. Integer paise only — never floats.
//
// Used by the compliance handlers (gst.js, tds.js), by the invoice generator
// and by the landing-page sample invoice, so all three agree to the paisa.

/**
 * 15-character GSTIN: 2-digit state code, 5 letters + 4 digits (PAN), entity
 * number (letter + digit), the literal `Z`, then a checksum character.
 */
const GSTIN_RE = /^(\d{2})[A-Z]{5}\d{4}[A-Z]\dZ[A-Z\d]$/;

/** First two digits of a GSTIN are the state code. */
export function stateCodeFromGstin(gstin) {
  if (!gstin) return null;
  const m = GSTIN_RE.exec(String(gstin).trim().toUpperCase());
  return m ? m[1] : null;
}

/**
 * PAN of a GSTIN holder: characters 3-12, i.e. the GSTIN minus its 2-digit
 * state code. A GSTIN is a PAN with a state prefix, so this is the cheapest
 * honest way to get a deductor's PAN without storing it twice.
 */
export function panFromGstin(gstin) {
  if (!gstin) return null;
  const m = GSTIN_RE.exec(String(gstin).trim().toUpperCase());
  return m ? m[0].slice(2, 12) : null;
}

// ---------------------------------------------------------------------------
// Financial year
// ---------------------------------------------------------------------------

/**
 * Indian FY runs 1 April to 31 March, so Q1 is Apr-Jun and Q4 is Jan-Mar of
 * the *following* calendar year. `fyStartYear` is the year the FY begins in:
 * 2025 -> 2025-26, Q1 = 2025-04-01..2025-06-30, Q4 = 2026-01-01..2026-03-31.
 */
export function quarterDates(quarter, fyStartYear) {
  const y = fyStartYear;
  const quarters = {
    1: { start: `${y}-04-01`, end: `${y}-06-30` },
    2: { start: `${y}-07-01`, end: `${y}-09-30` },
    3: { start: `${y}-10-01`, end: `${y}-12-31` },
    4: { start: `${y + 1}-01-01`, end: `${y + 1}-03-31` },
  };
  return quarters[quarter] || quarters[1];
}

/** 2025 -> '2025-26'. */
export function fyLabel(fyStartYear) {
  return `${fyStartYear}-${String(fyStartYear + 1).slice(-2)}`;
}

/**
 * Decide intra- vs inter-state supply from place of supply vs seller state.
 *
 * The seller is identified by its state code, not its GSTIN: Vayalabs is not
 * GST-registered yet, so it has no GSTIN to read the state from. An
 * unregistered / B2C buyer has no state either, and is always intra-state —
 * place of supply falls back to the seller's own state.
 */
export function resolveSupplyType(sellerState, buyerGstin) {
  if (!sellerState) return 'intra';
  const buyerState = stateCodeFromGstin(buyerGstin);
  if (!buyerState) return 'intra';
  return sellerState === buyerState ? 'intra' : 'inter';
}

/**
 * Tax on a single taxable value, in paise.
 * CGST and SGST are each half the tax; SGST takes the remainder so the two
 * always re-add to `totalTaxPaise` exactly.
 */
export function taxOnPaise(taxablePaise, rate, supplyType) {
  const totalTaxPaise = Math.round((taxablePaise * rate) / 100);
  return taxSplitOnKnownTax(totalTaxPaise, supplyType);
}

/**
 * Split a tax amount that is already known into CGST/SGST or IGST.
 *
 * Unlike taxOnPaise this never re-derives the tax from the taxable value.
 * Inclusive pricing knows the tax exactly — it is whatever is left of the
 * gross the customer paid — and re-deriving it can land a paisa away from
 * that gross (₹100 gross at 18% derives ₹1,525.50 of tax but contains only
 * ₹1,525).
 */
export function taxSplitOnKnownTax(totalTaxPaise, supplyType) {
  if (supplyType === 'inter') {
    return { cgstPaise: 0, sgstPaise: 0, igstPaise: totalTaxPaise, totalTaxPaise };
  }
  const cgstPaise = Math.round(totalTaxPaise / 2);
  return { cgstPaise, sgstPaise: totalTaxPaise - cgstPaise, igstPaise: 0, totalTaxPaise };
}

/**
 * Split a GST-inclusive gross amount into its taxable value and the tax
 * inside it, in paise.
 *
 * The tax is whatever is left of the gross after the taxable value is taken
 * out, so the two always re-add to the gross exactly. Computing the tax
 * separately from the taxable value does not: rounding lands the pair a paisa
 * apart from what the customer was charged.
 */
export function splitInclusiveTax(grossPaise, rate) {
  const taxablePaise = Math.round(grossPaise / (1 + rate / 100));
  return { taxablePaise, totalTaxPaise: grossPaise - taxablePaise };
}

/** Format paise as an Indian-locale amount with exactly two decimals. */
export function formatPaise(paise) {
  return (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Round to a whole rupee, half away from zero, in integer arithmetic.
 * Dividing by 100 and calling Math.round is a float trap: 1.15 lands on
 * 1.14999... and rounds the wrong way.
 */
export function roundOffToRupee(paise) {
  return Math.floor((paise + 50) / 100) * 100;
}

// ---------------------------------------------------------------------------
// TDS
// ---------------------------------------------------------------------------

export const TDS_RATES = {
  '194J': { label: 'Professional Fees', rate: 10 },
  '194H': { label: 'Commission / Brokerage', rate: 5 },
  '194C': { label: 'Contract Payments', rate: 2 },
  '194I': { label: 'Rent', rate: 10 },
  '194DA': { label: 'Life Insurance', rate: 5 },
  'other': { label: 'Other', rate: 10 },
};

/**
 * s.194J: 2% while total payments to one vendor in the financial year are
 * ₹30,000 or less, 10% above that. The threshold is annual and aggregate, so
 * `fyTotalPaidPaise` is the running total including this payment.
 */
export const TDS_THRESHOLD_194J_PAISE = 3000000;

/**
 * TDS base is the value of the supply. Under s.2(7) GST is excluded when it is
 * shown separately on the invoice — pass the GST-exclusive value as
 * `taxablePaise` in that case.
 */
export function calculateTdsPaise({
  taxablePaise,
  sectionCode = '194J',
  ratePercent,
  fyTotalPaidPaise = 0,
  applyThreshold = true,
}) {
  const config = TDS_RATES[sectionCode] || TDS_RATES.other;
  let rate = ratePercent != null ? ratePercent : config.rate;
  const notes = [];

  if (sectionCode === '194J' && applyThreshold && fyTotalPaidPaise <= TDS_THRESHOLD_194J_PAISE) {
    if (ratePercent == null) {
      rate = 2;
      notes.push('Reduced 2% rate applied: financial-year total is within the ₹30,000 threshold for 194J.');
    }
  }

  const amountPaise = Math.round((taxablePaise * rate) / 100);
  return { rate, amountPaise, sectionCode, notes };
}