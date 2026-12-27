// ponytail: index.html on Chitragupta gets this check; the legacy landing page was a
// TSX component, so the same guard is here. The failure this prevents is a
// marketing claim with no code behind it — which is how "batch numbers" and
// "variants" ended up on the page at all. Keep this list in step with reality:
// when a feature ships, delete its line. When a claim is added, add the file that
// implements it.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { TRIAL_DAYS, PRICING } from './pricing'

const page = readFileSync(resolve(__dirname, '../app/page.tsx'), 'utf8')

describe('landing-page claims map to code', () => {
  it('claims batch tracking only because the API has batches', () => {
    // The page used to be forbidden from mentioning batches at all, because no
    // batch existed. They do now: stock_batches and its handlers (KAN-125).
    // The claim is allowed only while the code is behind it.
    expect(page).toMatch(/batch tracking/i)
    const stockHandler = readFileSync(resolve(__dirname, '../api/business/handlers/stock.js'), 'utf8')
    expect(stockHandler).toContain('stock_batches')
  })

  it('does not claim product variants', () => {
    // `variant=` is a shadcn Button prop and will never match. What would match is
    // the feature being described to a customer.
    expect(page).not.toMatch(/product variant/i)
    expect(page).not.toMatch(/variants? (like|such as|including)/i)
    expect(page).not.toMatch(/(size|colour|color) and (size|colour|color)/i)
  })

  it('claims low-stock alerts, which are implemented', () => {
    // Backed by stock.min_stock_level, the dashboard count, and
    // lib/notifications.ts feeding the notification bell.
    expect(page).toMatch(/low-stock alerts/i)
    expect(readFileSync(resolve(__dirname, 'notifications.ts'), 'utf8')).toMatch(/low-stock/)
  })

  it('routes every low-stock surface through one rule', () => {
    // The claim on the landing page is that a reorder level you set is what gets
    // flagged. That was false for two of three surfaces: the dashboard used <10
    // and the bell used <=5, ignoring min_stock_level entirely. These assertions
    // fail if anyone hardcodes a threshold again.
    const surfaces = [
      'app/(authenticated)/dashboard/page.tsx',
      'app/(authenticated)/dashboard/stock/page.tsx',
      'lib/notifications.ts',
    ]
    for (const file of surfaces) {
      const source = readFileSync(resolve(__dirname, '..', file), 'utf8')
      expect(source, `${file} must not hardcode a low-stock threshold`).not.toMatch(
        /\.lte\('quantity',\s*\d+\)/,
      )
      expect(source, `${file} must not hardcode a low-stock threshold`).not.toMatch(
        /\.lt\('quantity',\s*\d+\)/,
      )
      expect(source, `${file} must not compare quantity to min_stock_level inline`).not.toMatch(
        /quantity\s*<=\s*\w+\.min_stock_level/,
      )
    }
  })

  it('describes GSTIN checking accurately rather than claiming portal verification', () => {
    expect(page).not.toMatch(/GSTIN verification/i)
    expect(page).toMatch(/state code/i)
  })

  it('does not invent a customer count or testimonial', () => {
    expect(page).not.toMatch(/\d[\d,]*\+ (businesses|clients|customers|shops)/i)
    expect(page).not.toMatch(/trusted by/i)
  })

  it('quotes the owner-confirmed price and trial length from lib/pricing', () => {
    expect(PRICING.monthlyPrice).toBe(999)
    expect(TRIAL_DAYS).toBe(14)
    // The page must read the constant, never a hardcoded literal — that is what
    // stops the marketing price drifting from the plan.
    expect(page).toContain('PRICING.monthlyPrice')
    expect(page).toContain('TRIAL_DAYS')
    expect(page).not.toMatch(/₹\s?\d{3,}/)
  })

  it('marks e-Invoice and e-Way Bill as Beta, without promising an IRN', () => {
    expect(page).toMatch(/e-Invoice (&|and) e-Way Bill \(Beta\)/)
    // The API records the request; there is no GST portal client yet, so the
    // page must not say it generates or cancels an IRN (KAN-125).
    expect(page).not.toMatch(/Generate IRN/i)
    expect(page).not.toMatch(/cancel IRN/i)
  })

  it('claims a sale moves the stock, because it now does', () => {
    // The stock-movement engine (KAN-130) makes the claim true: a bill that
    // names a stock item decrements it — the variant and the lot with it —
    // and a purchase increments it. The copy was removed on 2026-12-02 while
    // the claim was false; it is back now that it is true.
    expect(page).toMatch(/moves the shelf straight away/i)
  })

  it('offers a demo CTA by email', () => {
    expect(page).toContain('mailto:hello@vayalabs.in')
  })

  it('attributes the product to Vaya Labs', () => {
    expect(page).toMatch(/vayalabs\.in/)
  })
})
