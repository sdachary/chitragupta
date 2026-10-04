// Single source of truth for plan pricing and trial limits.
//
// Owner decisions 2026-10-04:
//   - ₹999/month. Annual is ₹9,990 — ten months paid, two free.
//   - Trial is 14 days OR 100 transactions, whichever ends first.
//   - No card at signup. The trial starts on email verification, so "no card
//     needed" is truthful.

export const TRIAL_DAYS = 14;

/** Transactions allowed during the trial. The trial ends at whichever limit hits first. */
export const TRIAL_TRANSACTION_LIMIT = 100;

export const PRICING = {
  currency: 'INR',
  monthlyPrice: 999,
  /** Ten months paid, two free. */
  annualPrice: 9990,
  gstRate: 18,
};

export function formatInr(amount) {
  return amount.toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

/** What the annual plan works out to per month, so the saving is never hand-typed. */
export function annualMonthlyEquivalent() {
  return Math.round(PRICING.annualPrice / 12);
}

export function annualSavingMonths() {
  return 12 - Math.round(PRICING.annualPrice / PRICING.monthlyPrice);
}

/**
 * The annual block rendered as "Pricing announced soon" while `annualPrice` was
 * null. Kept so there is one place to change if the plan is ever withdrawn.
 */
export function annualBlock() {
  if (PRICING.annualPrice == null) {
    return { available: false, label: 'Pricing announced soon', note: 'Ask us about annual billing.' };
  }
  return {
    available: true,
    label: `₹${formatInr(PRICING.annualPrice)}/year`,
    note: `${annualSavingMonths()} months free versus monthly billing.`,
  };
}
