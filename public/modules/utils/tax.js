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
 * Decide intra- vs inter-state supply from place of supply vs seller state.
 * An unregistered / B2C buyer is always intra-state.
 */
export function resolveSupplyType(sellerGstin, buyerGstin) {
  const sellerState = stateCodeFromGstin(sellerGstin);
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
  if (supplyType === 'inter') {
    return { cgstPaise: 0, sgstPaise: 0, igstPaise: totalTaxPaise, totalTaxPaise };
  }
  const cgstPaise = Math.round(totalTaxPaise / 2);
  return { cgstPaise, sgstPaise: totalTaxPaise - cgstPaise, igstPaise: 0, totalTaxPaise };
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