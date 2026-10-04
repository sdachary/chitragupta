// ponytail: the landing page shows these numbers to prospective clients. If
// this fails, the site is quoting a wrong tax figure to a CA.
import { describe, it, expect } from '@jest/globals';
import {
  taxOnPaise,
  resolveSupplyType,
  stateCodeFromGstin,
  formatPaise,
  roundOffToRupee,
  calculateTdsPaise,
  TDS_THRESHOLD_194J_PAISE,
} from '../../../public/modules/utils/tax.js';

const SELLER_29 = '29AABCR1234A1Z5';
const BUYER_27 = '27AAXPG8731L1ZP';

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
    expect(resolveSupplyType(SELLER_29, BUYER_27)).toBe('inter');
  });

  it('is intra-state for an unregistered buyer', () => {
    expect(resolveSupplyType(SELLER_29, null)).toBe('intra');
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