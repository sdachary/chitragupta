// Single source of truth for plan pricing and trial length.
//
// Owner decision 2026-10-04:
//   - Monthly price ₹999 (Bepara is ₹600).
//   - No card is collected at signup. The 14-day trial starts when the email
//     address is verified, so "no card needed" is truthful.
//   - An annual plan was not requested; leave null until the owner confirms.
//     `annualBlock()` is the single place to change when that happens.

export const TRIAL_DAYS = 14;

export const PRICING = {
  currency: 'INR',
  monthlyPrice: 999,
  /** null until the owner confirms an annual plan. */
  annualPrice: null,
  gstRate: 18,
};

export function formatInr(amount) {
  return amount.toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

/**
 * The annual block renders as "Pricing announced soon" while `annualPrice` is
 * null, so no placeholder copy has to be edited by hand later.
 */
export function annualBlock() {
  if (PRICING.annualPrice == null) {
    return { available: false, label: 'Pricing announced soon', note: 'Ask us about annual billing.' };
  }
  return {
    available: true,
    label: `₹${formatInr(PRICING.annualPrice)}/year`,
    note: `Two months free versus monthly billing.`,
  };
}