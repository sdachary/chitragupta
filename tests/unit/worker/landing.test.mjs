// ponytail: pricing is single-sourced in lib/pricing.ts — this test ensures
// the constants are what the owner decided and haven't drifted.
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { PRICING, TRIAL_DAYS, TRIAL_INVOICE_LIMIT, annualSavingMonths } from '../../../lib/pricing.ts';

describe('pricing constants', () => {
  it('quotes the owner-confirmed monthly price', () => {
    expect(PRICING.monthlyPrice).toBe(999);
  });

  it('advertises the 14-day trial and invoice limit', () => {
    expect(TRIAL_DAYS).toBe(14);
    expect(TRIAL_INVOICE_LIMIT).toBe(100);
  });

  it('renders the annual plan at ten months for twelve', () => {
    // Owner decision 2026-11-29: ₹9,999 a year. It is NOT 999 * 10 — it is
    // ₹9,990 plus ₹9 — so the old "ten times the monthly price" assertion is
    // gone. What still has to hold is "two months free".
    expect(PRICING.monthlyPrice).toBe(999);
    expect(PRICING.annualPrice).toBe(9999);
    expect(annualSavingMonths()).toBe(2);
  });

  it('has GST inside the price', () => {
    expect(PRICING.gstRate).toBe(18);
  });
});