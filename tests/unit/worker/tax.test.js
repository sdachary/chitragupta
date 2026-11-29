// ponytail: the landing page shows these numbers to prospective clients. If
// this fails, the site is quoting a wrong tax figure to a CA.
import { describe, it, expect } from '@jest/globals';
import {
  taxOnPaise,
  taxSplitOnKnownTax,
  splitInclusiveTax,
  resolveSupplyType,
  stateCodeFromGstin,
  formatPaise,
  roundOffToRupee,
  calculateTdsPaise,
  TDS_THRESHOLD_194J_PAISE,
} from '../../../public/modules/utils/tax.js';
import { computeSubscriptionInvoiceTotals } from '../../../public/modules/utils/seller.js';

const SELLER_29 = '29AABCR1234A1Z5';
const BUYER_27 = '27AAXPG8731L1ZP';
const ODISHA_GSTIN = '21AAXPG8731L1ZP';

describe('GSTIN state code', () => {
  it('extracts the state code', () => {
    expect(stateCodeFromGstin(SELLER_29)).toBe('29');
    expect(stateCodeFromGstin(BUYER_27)).toBe('27');
  });

  it('rejects malformed GSTINs', () => {
    expect(stateCodeFromGstin('29AABCR1234A1Z')).toBeNull();
    expect(stateCodeFromGstin('URP')).toBeNull();
    expect(stateCodeFromGstin('')).toBeNull();
    expect(stateCodeFromGstin(null)).toBeNull();
  });
});

describe('resolveSupplyType', () => {
  it('is inter-state when the state codes differ', () => {
    expect(resolveSupplyType('29', BUYER_27)).toBe('inter');
  });

  it('is intra-state for an unregistered buyer', () => {
    expect(resolveSupplyType('29', null)).toBe('intra');
  });

  it('works for a seller with no GSTIN, only a state', () => {
    // Vayalabs is not GST-registered yet, so the seller is identified by its
    // state code alone.
    expect(resolveSupplyType('21', ODISHA_GSTIN)).toBe('intra');
    expect(resolveSupplyType('21', BUYER_27)).toBe('inter');
    expect(resolveSupplyType(null, BUYER_27)).toBe('intra');
  });
});

describe('splitInclusiveTax — the price already carries the GST', () => {
  it('carves 18% back out of ₹999 and ₹9,999', () => {
    expect(splitInclusiveTax(99900, 18)).toEqual({ taxablePaise: 84661, totalTaxPaise: 15239 });
    expect(splitInclusiveTax(999900, 18)).toEqual({ taxablePaise: 847373, totalTaxPaise: 152527 });
  });

  it('leaves the two halves adding back to the gross, to the paisa', () => {
    // Deriving the tax from the taxable value instead would land a paisa
    // apart: ₹100 gross at 18% derives ₹1,525.50 of tax but contains only
    // ₹1,525.
    for (const gross of [10000, 99900, 999900, 1, 7]) {
      const { taxablePaise, totalTaxPaise } = splitInclusiveTax(gross, 18);
      expect(taxablePaise + totalTaxPaise).toBe(gross);
    }
  });

  it('splits a known tax into CGST and SGST, or all IGST', () => {
    expect(taxSplitOnKnownTax(15239, 'intra')).toEqual({
      cgstPaise: 7620, sgstPaise: 7619, igstPaise: 0, totalTaxPaise: 15239,
    });
    expect(taxSplitOnKnownTax(15239, 'inter')).toEqual({
      cgstPaise: 0, sgstPaise: 0, igstPaise: 15239, totalTaxPaise: 15239,
    });
  });
});

describe('the Vayalabs subscription invoice', () => {
  const seller = { legal_name: 'Vayalabs', gstin: null, state_code: '21', tax_mode: 'none', sac_code: '998314' };

  it('is a Bill of Supply with no tax while Vayalabs is unregistered', () => {
    const totals = computeSubscriptionInvoiceTotals({ seller, grossPaise: 99900 });
    expect(totals.invoice_type).toBe('bill_of_supply');
    expect(totals.taxable_paise).toBe(99900);
    expect(totals.total_tax_paise).toBe(0);
    expect(totals.place_of_supply).toBe('21');
  });

  it('is CGST + SGST for an Odisha customer once registered', () => {
    const registered = { ...seller, gstin: ODISHA_GSTIN, tax_mode: 'inclusive' };
    const totals = computeSubscriptionInvoiceTotals({ seller: registered, buyerGstin: ODISHA_GSTIN, grossPaise: 99900 });
    expect(totals.invoice_type).toBe('tax_invoice');
    expect(totals.taxable_paise).toBe(84661);
    expect(totals.cgst_paise + totals.sgst_paise).toBe(15239);
    expect(totals.igst_paise).toBe(0);
    expect(totals.place_of_supply).toBe('21');
  });

  it('is IGST for a customer in another state', () => {
    const registered = { ...seller, gstin: ODISHA_GSTIN, tax_mode: 'inclusive' };
    const totals = computeSubscriptionInvoiceTotals({ seller: registered, buyerGstin: BUYER_27, grossPaise: 99900 });
    expect(totals.igst_paise).toBe(15239);
    expect(totals.cgst_paise).toBe(0);
    expect(totals.place_of_supply).toBe('27');
  });

  it('sends a B2C buyer the Odisha split, because that is where the supply is from', () => {
    const registered = { ...seller, gstin: ODISHA_GSTIN, tax_mode: 'inclusive' };
    const totals = computeSubscriptionInvoiceTotals({ seller: registered, buyerGstin: null, grossPaise: 99900 });
    expect(totals.igst_paise).toBe(0);
    expect(totals.cgst_paise + totals.sgst_paise).toBe(15239);
    expect(totals.place_of_supply).toBe('21');
  });
});

describe('taxOnPaise — landing-page sample', () => {
  // NOTE: the owner's CA should confirm this sample before a client demo.
  // SAC 9983, consulting fee, intra-state, 9% + 9%.
  const taxablePaise = 1000000;
  const tax = taxOnPaise(taxablePaise, 18, 'intra');

  it('splits GST evenly', () => {
    expect(tax.cgstPaise).toBe(90000);
    expect(tax.sgstPaise).toBe(90000);
    expect(tax.igstPaise).toBe(0);
    expect(tax.totalTaxPaise).toBe(180000);
  });

  it('produces the advertised totals', () => {
    const invoiceTotal = taxablePaise + tax.totalTaxPaise;
    expect(formatPaise(taxablePaise)).toBe('10,000.00');
    expect(formatPaise(tax.cgstPaise)).toBe('900.00');
    expect(formatPaise(tax.sgstPaise)).toBe('900.00');
    expect(formatPaise(invoiceTotal)).toBe('11,800.00');
  });

  it('charges full IGST inter-state for the same supply', () => {
    const inter = taxOnPaise(taxablePaise, 18, 'inter');
    expect(inter.igstPaise).toBe(180000);
    expect(inter.cgstPaise).toBe(0);
    expect(inter.sgstPaise).toBe(0);
    expect(inter.totalTaxPaise).toBe(tax.totalTaxPaise);
  });

  it('keeps CGST + SGST equal to the total tax on odd amounts', () => {
    // 999999 paise at 18% = 179999.82 -> 180000 paise tax, halved evenly.
    const odd = taxOnPaise(999999, 18, 'intra');
    expect(odd.cgstPaise + odd.sgstPaise).toBe(odd.totalTaxPaise);
    expect(odd.totalTaxPaise).toBe(180000);
  });

  it('charges nothing on a zero-rated supply', () => {
    const exempt = taxOnPaise(500000, 0, 'intra');
    expect(exempt.totalTaxPaise).toBe(0);
  });
});

describe('roundOffToRupee', () => {
  it('rounds up at the half rupee', () => {
    expect(roundOffToRupee(150)).toBe(200);
    expect(roundOffToRupee(1150)).toBe(1200);
  });

  it('rounds down below the half rupee', () => {
    expect(roundOffToRupee(105)).toBe(100);
    expect(roundOffToRupee(1049)).toBe(1000);
  });
});

describe('calculateTdsPaise — 194J', () => {
  it('charges 2% within the ₹30,000 annual threshold', () => {
    const res = calculateTdsPaise({ taxablePaise: 1000000, sectionCode: '194J', fyTotalPaidPaise: 2000000 });
    expect(res.rate).toBe(2);
    expect(res.amountPaise).toBe(20000);
    expect(res.notes.length).toBe(1);
  });

  it('charges 10% once the annual total exceeds the threshold', () => {
    const res = calculateTdsPaise({ taxablePaise: 1000000, sectionCode: '194J', fyTotalPaidPaise: 4000000 });
    expect(res.rate).toBe(10);
    expect(res.amountPaise).toBe(100000);
  });

  it('treats exactly ₹30,000 as within the threshold', () => {
    const res = calculateTdsPaise({
      taxablePaise: TDS_THRESHOLD_194J_PAISE,
      sectionCode: '194J',
      fyTotalPaidPaise: TDS_THRESHOLD_194J_PAISE,
    });
    expect(res.rate).toBe(2);
  });

  it('honours an explicit rate override and skips the threshold', () => {
    const res = calculateTdsPaise({ taxablePaise: 1000000, sectionCode: '194J', ratePercent: 10 });
    expect(res.rate).toBe(10);
    expect(res.amountPaise).toBe(100000);
  });

  it('uses the section rate for other sections', () => {
    expect(calculateTdsPaise({ taxablePaise: 1000000, sectionCode: '194I' }).rate).toBe(10);
    expect(calculateTdsPaise({ taxablePaise: 1000000, sectionCode: '194C' }).rate).toBe(2);
    expect(calculateTdsPaise({ taxablePaise: 1000000, sectionCode: '194H' }).rate).toBe(5);
  });

  it('excludes GST from the base — 10% of 10,000 is 1,000, not 1,180', () => {
    const res = calculateTdsPaise({
      taxablePaise: 1000000,
      sectionCode: '194J',
      ratePercent: 10,
      applyThreshold: false,
    });
    expect(res.amountPaise).toBe(100000);
    expect(formatPaise(res.amountPaise)).toBe('1,000.00');
  });
});