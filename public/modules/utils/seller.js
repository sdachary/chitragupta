// Seller-of-record configuration for the subscription invoices Vayalabs issues.
//
// One seller, one row. Vayalabs is not GST-registered yet, so the row starts
// with tax_mode 'none': the invoice is a Bill of Supply with no tax columns.
// When registration lands, set gstin + state_code and flip tax_mode to
// 'inclusive' — the prices are gross, so the tax is carved back out of them.
//
// The row is read fresh on every invoice rather than cached: the one thing
// that changes it is GST registration, and a cached 'none' would keep issuing
// Bill of Supply invoices after the flip.

import { getSupabaseAdmin, getSupabase } from './supabase.js';
import { resolveSupplyType, splitInclusiveTax, stateCodeFromGstin, taxSplitOnKnownTax } from './tax.js';

export const DEFAULT_SELLER = {
  legal_name: 'Vayalabs',
  gstin: null,
  /** Odisha. Vayalabs is registered in Odisha, not Karnataka. */
  state_code: '21',
  /** 'none' = Bill of Supply (unregistered). 'inclusive' = Tax Invoice. */
  tax_mode: 'none',
  sac_code: '998314',
  invoice_prefix: 'VAY',
  address: null,
  email: null,
};

export async function getSellerConfig(env) {
  try {
    const db = getSupabaseAdmin(env) || getSupabase(env);
    const { data, error } = await db.from('seller_config').select('*').limit(1).maybeSingle();
    if (!error && data) return { ...DEFAULT_SELLER, ...data };
  } catch {
    // DB unreachable — the built-in default is the safe answer: a Bill of
    // Supply with no tax, never a tax invoice we cannot substantiate.
  }
  return DEFAULT_SELLER;
}

/**
 * The tax breakdown for one subscription invoice, in paise.
 *
 *   none      → Bill of Supply. The gross is the whole amount, no tax columns.
 *   inclusive → Tax Invoice. The prices are gross, so 18% is carved back out
 *               of them. Place of supply is the customer's GSTIN state, and a
 *               B2C buyer with no GSTIN is supplied from the seller's own
 *               state — Odisha — so it is CGST + SGST, not IGST.
 */
export function computeSubscriptionInvoiceTotals({ seller, buyerGstin, grossPaise, rate = 18 }) {
  const s = { ...DEFAULT_SELLER, ...(seller || {}) };

  if (s.tax_mode !== 'inclusive') {
    return {
      tax_mode: 'none',
      invoice_type: 'bill_of_supply',
      gross_paise: grossPaise,
      taxable_paise: grossPaise,
      cgst_paise: 0,
      sgst_paise: 0,
      igst_paise: 0,
      total_tax_paise: 0,
      supply_type: 'intra',
      place_of_supply: s.state_code,
    };
  }

  const supplyType = resolveSupplyType(s.state_code, buyerGstin);
  const { taxablePaise, totalTaxPaise } = splitInclusiveTax(grossPaise, rate);
  const { cgstPaise, sgstPaise, igstPaise } = taxSplitOnKnownTax(totalTaxPaise, supplyType);

  return {
    tax_mode: 'inclusive',
    invoice_type: 'tax_invoice',
    gross_paise: grossPaise,
    taxable_paise: taxablePaise,
    cgst_paise: cgstPaise,
    sgst_paise: sgstPaise,
    igst_paise: igstPaise,
    total_tax_paise: totalTaxPaise,
    supply_type: supplyType,
    place_of_supply: stateCodeFromGstin(buyerGstin) || s.state_code,
  };
}

/** Paise as a two-decimal rupee string — what the invoice and the DB store. */
export function paiseToRupees(paise) {
  return (paise / 100).toFixed(2);
}
