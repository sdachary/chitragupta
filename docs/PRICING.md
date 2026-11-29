# Chitragupta Pricing

Owner decisions: 2026-10-04 set the figures, 2026-10-05 collapsed the paid
tiers to one, 2026-11-29 consolidated the product and moved the price to
₹9,999/year with a daily trial cap. The database rows live in
`supabase/migrations/20261129001_consolidate_foundation.sql`, and
`tests/unit/worker/subscription.test.js` asserts the plan cards, the schema and
this file against it.

Both prices are **GST-inclusive**. ₹999 is the amount the customer pays — the
18% is already inside it, and no tax is added on top. The invoice carves the tax
back out of the gross; see `docs/SELLER.md`.

## Trial — ₹0
- **14 days from email verification**
- **25 recorded transactions a day** — a soft cap that resets at midnight IST
- 2 members
- 1 organization
- Reports, CSV import, GST compliance
- No card required. The trial starts on email verification.

After the 14 days the account goes **read-only**: everything recorded stays
readable and exportable, and only new writes are refused.

## Paid — ₹999/month
- Unlimited transactions
- Unlimited members
- Unlimited organizations
- TDS compliance, API access, priority support

## Annual — ₹9,999/year
- Everything in the monthly plan
- **₹833/month equivalent — ten months paid, two free**
- One-time payment for the whole year

₹9,999 is **not** ten times ₹999 — it is ₹9,990 plus ₹9. The old code and the
old migration wrote the annual price as `999 * 10`, so that expression had to
be broken when the price changed. The annual price is now its own literal.

## How the two tiers work internally

| | Key | Shown to customers as |
|---|---|---|
| Trial | `FREE` | **Trial** |
| Paid | `PAID` | **Paid** |

`FREE` is the internal key for the trial tier, not a claim that it is unlimited —
it is capped at 25 transactions a day. The UI labels it "Trial" because
printing "FREE" next to a 14-day trial reads as a permanent free tier.

`FREE` is also the key `subscriptionBlockReason` compares against to expire a
trial. Renaming it would touch the one path that decides who gets locked out, so
it stays.

## What is configured where

| What | Where |
|------|-------|
| Plan prices and limits | `chitragupta.subscription_pricing`, `chitragupta.plan_limits` |
| Allowed tier values | `CHECK (tier IN ('FREE','PAID'))`, set by the migration |
| Plan cards, used when the DB read fails | `public/modules/business/handlers/subscription.js` |
| Trial gate | `public/modules/utils/subscription.js` |
| Daily cap window (IST midnight) | `startOfIstDayIso` in `public/modules/utils/subscription.js` |
| Seller of record and GST treatment | `chitragupta.seller_config`, `public/modules/utils/seller.js` |
| Request rate limits per tier | `public/modules/middleware/rate-limit.js` |
| `trial_end` column and backfill | `supabase/migrations/20261004001_trial_14_days.sql` |

`src/pricing.ts` also carries these figures but **nothing imports it**. It is
kept as a readable record of the decision, not as configuration — changing a
price means a migration.

## Cancelling
`subscription_status` is `active`, `past_due` or `canceled`. A canceled
organization keeps read and export access; only the write path closes.

## Trial expiry, precisely
An expired trial does not delete or hide anything. `subscriptionBlockReason`
returns a reason and `subscriptionLimitCheck` answers 403 on the write path, so
an expired account is read-only. Records stay readable and exportable.

## The daily cap, precisely
The cap counts transactions created since midnight **IST**, not the calendar
month and not the whole trial. `transactions` carries
`(business_id, created_at DESC)` for exactly this query, so the count is an
index scan. A trial that straddles a month boundary does not lose its
allowance, and a trial that signs up on the 28th is not handed three days
instead of fourteen.

## Wiping the test data
`scripts/reset-tenants.sql` truncates every tenant table in all three schemas
and keeps the price, the plan limits, the seller config and the reference data.
It refuses to run once `chitragupta.wipe_guard.real_users` is true. It runs
twice: December, and 2027-02-28.
