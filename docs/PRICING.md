# Chitragupta Pricing

Owner decisions: 2026-10-04 set the figures, 2026-10-05 collapsed the paid
tiers to one. The database rows live in
`supabase/migrations/20261004002_single_paid_tier.sql`, and
`tests/unit/worker/subscription.test.js` asserts the plan cards, the schema and
this file against it.

## Trial — ₹0
- **14 days, or 100 recorded transactions — whichever ends first**
- Up to 5 members
- 1 organization
- Reports, CSV import, GST compliance
- No card required. The trial starts on email verification.

## Paid — ₹999/month
- Unlimited transactions
- Unlimited members
- Unlimited organizations
- TDS compliance, API access, priority support

## Annual — ₹9,990/year
- Everything in the monthly plan
- **₹833/month equivalent — ten months paid, two free**
- One-time payment for the whole year

## How the two tiers work internally

| | Key | Shown to customers as |
|---|---|---|
| Trial | `FREE` | **Trial** |
| Paid | `PAID` | **Paid** |

`FREE` is the internal key for the trial tier, not a claim that it is unlimited —
it is capped at 100 transactions a month. The UI labels it "Trial" because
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
