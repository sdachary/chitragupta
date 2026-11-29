// Single source of truth for plan pricing and trial limits.
//
// Owner decisions 2026-10-04, consolidated 2026-11-29:
//   - ₹999/month. Annual is ₹9,999 — ten months paid, two free.
//   - Both prices are GST-inclusive: ₹999 already carries the 18% GST, so the
//     number a customer pays is the number on the invoice.
//   - Trial is 14 days from email verification, 25 records a day, 2 members.
//   - No card at signup. The trial starts on email verification, so "no card
//     needed" is truthful.

export const TRIAL_DAYS = 14;

/** Records allowed per day during the trial. A soft cap, not a lifetime one. */
export const TRIAL_DAILY_LIMIT = 25;

/** Members allowed on a trial workspace. */
export const TRIAL_MEMBER_LIMIT = 2;

export const PRICING = {
  currency: 'INR',
  monthlyPrice: 999,
  /** Ten months paid, two free. */
  annualPrice: 9999,
  /** GST already inside the price, as a percentage. */
  gstRate: 18,
};

export function formatInr(amount) {
  return amount.toLocaleString('en-IN', { maximumFractionDigits: 0 });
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
