// ponytail: three of these exist because the product shipped a lie that no test
// was watching. The trial was 7 days in the database and 14 everywhere else.
// The payment page printed a placeholder UPI id and IFSC. The Razorpay order was
// 100x the plan price. Each one is cheap to reintroduce, so each gets a check.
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
const migration = readFileSync(
  resolve(__dirname, '../supabase/migrations/20261004001_trial_14_days.sql'),
  'utf8',
)
const paymentsRoute = readFileSync(
  resolve(__dirname, '../api/dist/routes/payments.js'),
  'utf8',
)
const paymentsManualRoute = readFileSync(
  resolve(__dirname, '../api/dist/routes/payments-manual.js'),
  'utf8',
)
const billingRoute = readFileSync(
  resolve(__dirname, '../api/dist/routes/billing.js'),
  'utf8',
)
const adminPage = readFileSync(
  resolve(__dirname, '../app/(authenticated)/admin/subscriptions/page.tsx'),
  'utf8',
)

// The default the panel would extend a trial by, read out of the source rather
// than a second constant, so the assertion is about the real call.
function extendTrialDefault() {
  const m = adminPage.match(/async function extendTrial\([^)]*days:\s*number\s*=\s*(\d+)/)
  return m ? Number(m[1]) : null
}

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

  it('has a database default that matches the number we advertise', () => {
    // This is the check that would have caught the 7-day trial. TRIAL_DAYS is
    // only a constant in TypeScript; the value that actually gates access is
    // the column default in Postgres. They drifted apart and every merchant
    // silently got half the trial they were shown.
    expect(migration).toMatch(/SET DEFAULT \(NOW\(\) \+ INTERVAL '14 days'\)/)
    expect(migration).not.toMatch(/SET DEFAULT \(NOW\(\) \+ INTERVAL '(?!14 days)[\d ]+days'\)/)
  })

  it('caps invoices over the trial window, not the calendar month', () => {
    // A calendar-month count gave someone who signed up on the 28th three days
    // of allowance and someone who signed up on the 1st a full month.
    expect(migration).toMatch(/IF v_status = 'trial' THEN\s+v_window_start := v_trial_start/)
    expect(migration).toMatch(/date_trunc\('month', NOW\(\)\)/)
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

  it('enables Razorpay online payments', () => {
    // Owner decision 2026-11-08: Razorpay checkout is enabled for monthly and
    // annual subscriptions. The amount is derived from PRICING in lib/pricing.ts
    // (single source of truth). The API's payments route validates the plan and
    // creates the order server-side.
    expect(subscriptionPage).toContain('ONLINE PAYMENTS ARE ENABLED')
    expect(subscriptionPage).toContain('loadRazorpayScript')
    expect(subscriptionPage).toContain('razorpayKeysSet')
    expect(subscriptionPage).toContain('handlePayment')
    // The amount must be derived, never the literal 6000000 that meant ₹60,000.
    expect(subscriptionPage).toContain('PRICING.monthlyPrice * 100')
    expect(subscriptionPage).not.toMatch(/amount:\s*6000000/)
  })
})

// This is the blocker on re-enabling Razorpay. The route used to destructure
// `amount` out of the request body and hand it to Razorpay, which is not a price
// — it is a request to be charged that number. The client was asking for 6000000
// paise (₹60,000) on a ₹600 plan and nothing server-side objected.
describe('payment amounts come from the server, never the request', () => {
  it('does not read an amount out of the request body', () => {
    // The old line, verbatim: `const { subscription_id, amount } = await c.req.json();`
    expect(paymentsRoute).not.toMatch(/const\s*\{[^}]*\bamount\b[^}]*\}\s*=\s*await\s*c\.req\.json\(\)/)
    expect(paymentsRoute).not.toMatch(/await\s*c\.req\.(?:json|parseBody)\(\)[\s\S]{0,80}amount\s*[,}]/)
    // The body may name a plan. It may not name a price.
    expect(paymentsRoute).toMatch(/const \{ subscription_id, plan \} = await c\.req\.json\(\)/)
  })

  it('prices the plan server-side, in paise, matching lib/pricing.ts', () => {
    const block = paymentsRoute.slice(
      paymentsRoute.indexOf('PLAN_AMOUNT_PAISE'),
      paymentsRoute.indexOf('};', paymentsRoute.indexOf('PLAN_AMOUNT_PAISE')),
    )
    // ₹999 = 99900 paise, ₹9,999 = 999900 paise. The bug was a factor of 100
    // in exactly this direction.
    expect(block).toMatch(/monthly:\s*99900/)
    expect(block).toMatch(/annual:\s*999900/)
    // And they must be the same numbers lib/pricing.ts renders.
    expect(PRICING.monthlyPrice * 100).toBe(99900)
    expect(PRICING.annualPrice * 100).toBe(999900)
  })

  it('keeps the manual-payment amounts on the same price', () => {
    // payments-manual.js is the live path (Razorpay parked). A second copy of
    // the price with no test is how two prices happen.
    expect(paymentsManualRoute).toMatch(/monthly:\s*99900/)
    expect(paymentsManualRoute).toMatch(/annual:\s*999900/)
  })

  it('rejects an unknown plan rather than defaulting to a price', () => {
    expect(paymentsRoute).toMatch(/Unknown plan/)
    // A fallback like `PLAN_AMOUNT_PAISE[plan] ?? PLAN_AMOUNT_PAISE.monthly`
    // would hand out a free-ish subscription to anyone who typo'd the field.
    expect(paymentsRoute).not.toMatch(/PLAN_AMOUNT_PAISE\[plan\]\s*\?\?/)
  })

  it('scopes activation to the paying merchant', () => {
    // payment_orders.merchant_id is the authenticated caller. Without
    // .eq('merchant_id', merchantId) on the activation update, a client that
    // guessed another merchant's subscription id would activate that account with
    // its own payment.
    expect(paymentsRoute).toMatch(/\.eq\('id',\s*paymentOrder\.subscription_id\)[\s\S]{0,120}\.eq\('merchant_id',\s*merchantId\)/)
  })

  it('reports activation failure instead of returning success', () => {
    // The old code awaited the activation update, discarded its error, then told
    // the merchant their payment succeeded. If the row did not update they stayed
    // locked out on a plan they had paid for, with nothing logged and nothing to
    // trace. So the error must be captured and must change the response.
    expect(paymentsRoute).toMatch(/const \{ error: activateError \} = await supabase/)
    expect(paymentsRoute).toMatch(/if \(activateError\)[\s\S]{0,400}contact support/i)
  })

  it('gives the annual plan twelve months of access, not one', () => {
    expect(paymentsRoute).toMatch(/plan === 'annual' \? 12 : 1/)
  })
})

// The admin panel activates subscriptions by writing merchant_subscriptions
// directly, so it has to set the same columns the payment path sets. It did not:
// no plan_tier, so billing.js kept applying check_invoice_limit and the merchant
// stayed capped at 100 invoices for a plan they had paid for — while the panel
// displayed them as Active, so nothing looked wrong.
describe('the admin panel activates a subscription the same way the payment path does', () => {
  const activate = adminPage.slice(
    adminPage.indexOf('async function activateSubscription'),
    adminPage.indexOf('async function extendTrial'),
  )

  it('sets plan_tier, because that is what lifts the invoice cap', () => {
    // billing.js skips the limit check only on plan_tier === 'paid'.
    expect(billingRoute).toMatch(/subscription\.plan_tier === 'free'/)
    expect(activate).toMatch(/plan_tier:\s*'paid'/)
  })

  it('records the billing period it charged for', () => {
    expect(activate).toMatch(/billing_period:\s*months >= 12 \? 'annual' : 'monthly'/)
  })

  it('offers both periods, since annual is the owner-decided default', () => {
    expect(adminPage).toMatch(/activateSubscription\(m\.merchant_id, 12\)/)
    expect(adminPage).toMatch(/activateSubscription\(m\.merchant_id, 1\)/)
  })

  it('extends a trial by TRIAL_DAYS, not a hardcoded 7', () => {
    // The database shipped with a 7-day trial because this default was 7 while
    // lib/pricing.ts said 14. The number must come from the one config.
    expect(adminPage).toContain('TRIAL_DAYS')
    expect(adminPage).not.toMatch(/extendTrial\(m\.merchant_id,\s*\d+\)/)
    expect(extendTrialDefault()).not.toBe(7)
    expect(TRIAL_DAYS).toBe(14)
  })

  it('resets plan_tier to free when a trial is extended', () => {
    // Otherwise a merchant whose paid subscription lapsed back to trial keeps
    // the unlimited allowance.
    const extend = adminPage.slice(
      adminPage.indexOf('async function extendTrial'),
      adminPage.indexOf('async function fetchPendingOrders'),
    )
    expect(extend).toMatch(/plan_tier:\s*'free'/)
  })
})
