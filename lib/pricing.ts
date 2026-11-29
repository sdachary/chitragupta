// Single source of truth for plan pricing and trial limits.
// The landing page, the subscription screen and the API all read from here, so
// a price can never be quoted in two places with two different numbers.
//
// Owner decisions 2026-10-04, price revised 2026-10-06, revised again 2026-11-29:
//   - ₹999/month. Annual is ₹9,999 — ten months paid, two free.
//     Same as Chitragupta (owner decision 2026-10-06: one price everywhere).
//   - Both prices are GST-INCLUSIVE. ₹999 is what the customer pays; the 18%
//     is already inside that number and no tax is added on top.
//   - Trial is 14 days OR 100 invoices, whichever ends first.
//   - No card at signup. The trial starts on email verification, so "no card
//     needed" is truthful.
//   - Payment is collected manually (UPI/bank) and verified in the admin panel.
//     The Razorpay path is parked, not deleted — see
//     app/(authenticated)/subscription/page.tsx.

export const TRIAL_DAYS = 14

/** Invoices allowed during the trial. The trial ends at whichever limit hits first. */
export const TRIAL_INVOICE_LIMIT = 100

export const PRICING = {
  currency: 'INR',
  /** Price shown to the customer. GST is already inside it. */
  monthlyPrice: 999,
  /** Ten months paid, two free. ₹9,999 is not 999 * 10 — it is ₹9,990 plus ₹9. */
  annualPrice: 9999,
  /** GST already inside the price, as a percentage. */
  gstRate: 18,
} as const

export function formatInr(amount: number): string {
  return amount.toLocaleString('en-IN', { maximumFractionDigits: 0 })
}

/** What the annual plan works out to per month, so the saving is never hand-typed. */
export function annualMonthlyEquivalent(): number {
  return Math.round(PRICING.annualPrice / 12)
}

export function annualSavingMonths(): number {
  return 12 - Math.round(PRICING.annualPrice / PRICING.monthlyPrice)
}
