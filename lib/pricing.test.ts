// ponytail: three of these exist because the product shipped a lie that no test
// was watching. The trial was 7 days in the database and 14 everywhere else.
// The payment page printed a placeholder UPI id and IFSC. The Razorpay order was
// 100x the plan price. Each one is cheap to reintroduce, so each gets a check.
//
// The parts of this file that asserted the retired bepara payment route
// (api/dist/routes/payments.js, Razorpay checkout, merchant_subscriptions.plan_tier)
// were deleted when that API went away: the live payment path is a manual UTR
// that the API prices from subscription_pricing and a super-admin approves —
// and that is pinned by tests/unit/worker/paid-activation.test.js.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  PRICING,
  TRIAL_DAYS,
  TRIAL_INVOICE_LIMIT,
  formatInr,
  annualMonthlyEquivalent,
  annualSavingMonths,
} from './pricing'

const subscriptionPage = readFileSync(
  resolve(__dirname, '../app/(authenticated)/subscription/page.tsx'),
  'utf8',
)
const adminPage = readFileSync(
  resolve(__dirname, '../app/(authenticated)/admin/subscriptions/page.tsx'),
  'utf8',
)

describe('pricing', () => {
  it('charges ten months for the annual plan', () => {
    // Owner decision 2026-10-04, price revised 2026-11-29: pay for 10 months,
    // 2 free, at ₹9,999 a year. That is NOT 999 * 10 — it is ₹9,990 plus ₹9 —
    // so the old "ten times the monthly price" assertion is gone. What has to
    // hold is that the annual price is the decided number and that it still
    // works out to two months free.
    expect(PRICING.monthlyPrice).toBe(999)
    expect(PRICING.annualPrice).toBe(9999)
    expect(annualSavingMonths()).toBe(2)
  })

  it('derives the monthly equivalent rather than hand-typing it', () => {
    expect(annualSavingMonths()).toBe(2)
    expect(annualMonthlyEquivalent()).toBe(833)
    expect(formatInr(PRICING.annualPrice)).toBe('9,999')
  })

  it('shows a gross price, because the GST is inside it', () => {
    // The price is what the customer pays. "+ 18% GST" on the landing page
    // said it was a base price, which would have made the customer pay
    // ₹1,179 for a ₹999 plan.
    expect(PRICING.gstRate).toBe(18)
    expect(subscriptionPage).not.toMatch(/\+\s*\{PRICING\.gstRate\}%\s*GST/)
    expect(subscriptionPage).toContain('PRICING.gstRate')
  })
})

describe('trial limits', () => {
  it('is 14 days or 100 invoices, whichever ends first', () => {
    expect(TRIAL_DAYS).toBe(14)
    expect(TRIAL_INVOICE_LIMIT).toBe(100)
  })
})

describe('payment page honesty', () => {
  it('hardcodes no bank details', () => {
    // The page used to print `bepara@upi`, `4532 0100 1234` and `SBIN0012345`.
    // All three were placeholders. A merchant paying a plausible-looking but
    // wrong account loses the money, so there must be no literal in the source.
    expect(subscriptionPage).not.toMatch(/bepara@upi/)
    expect(subscriptionPage).not.toMatch(/\b\d{4}\s?\d{4}\s?\d{4}\b/)
    expect(subscriptionPage).not.toMatch(/IFSC:\s*<span[^>]*>[A-Z]{4}0{6,}/)
    expect(subscriptionPage).toContain('NEXT_PUBLIC_PAYMENT_UPI_ID')
    // Unset must produce an honest message, not an empty box.
    expect(subscriptionPage).toContain('not published on this page yet')
  })

  it('submits the UTR and never an amount', () => {
    // The payment is manual UPI/bank, so the UTR is the receipt: the page
    // sends the reference and the API prices the plan from
    // subscription_pricing. A client-supplied amount is a request to be
    // charged that number.
    expect(subscriptionPage).toContain('/subscription/upgrade')
    expect(subscriptionPage).toContain('payment_ref')
    expect(subscriptionPage).not.toMatch(/amount:\s*PRICING/)
    expect(subscriptionPage).not.toMatch(/amount:\s*\d{4,}/)
  })
})

describe('the admin panel extends a trial by the one configured length', () => {
  it('extends a trial by TRIAL_DAYS, not a hardcoded 7', () => {
    // The database shipped with a 7-day trial because this default was 7 while
    // lib/pricing.ts said 14. The number must come from the one config.
    expect(adminPage).toContain('TRIAL_DAYS')
    expect(adminPage).not.toMatch(/extendTrial\([^)]*days:\s*number\s*=\s*\d+/)
    expect(TRIAL_DAYS).toBe(14)
  })
})
