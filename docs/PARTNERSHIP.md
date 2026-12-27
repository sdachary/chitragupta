# Partnership features — commissions, referrals, gold pricing, payouts

The seven features behind KAN-116..122. One module per feature in `lib/`, one
Hono route group in `api/partnership/`, one migration for the tables.

| Task | Feature | Module |
| --- | --- | --- |
| KAN-116 | Partnership commission tracking | `lib/commission.ts` |
| KAN-117 | Referral / affiliate management | `lib/referral.ts` |
| KAN-118 | Gold weight calculation | `lib/calculation.ts` |
| KAN-119 | Gold purity tracking | `lib/purity.ts` |
| KAN-120 | Making charges | `lib/making-charge.ts` |
| KAN-121 | Payout / commission disbursement | `lib/payout.ts` |
| KAN-122 | Settlement reports | `lib/reports.ts` |

## The money rule

Every amount is **integer paise** inside the modules, exactly like
`lib/gst.ts`. A commission has to re-add to the payout exactly; a float rupee
loses a paisa on the way. The tables keep both forms: `amount` (rupees, for
SQL and reports) and `amount_paise` (the integer the arithmetic runs on).

TDS is not restated here: payouts use `calculateTDS(..., '194H')` from
`lib/gst.ts`, so the section and its rate live in one place.

## Data model

Migration `supabase/migrations/20261201001_partnership_commissions.sql`
(applied 2026-12-01 to the `postgres` database, schema `chitragupta`).

| Table | What it holds |
| --- | --- |
| `commission_rules` | How much of a base a partner earns. `partner_id NULL` = the workspace default; a partner rule beats it, and the most recently effective rule wins. |
| `commission_entries` | The ledger. One row per earning: a sale, a referral conversion or an adjustment. `pending → approved → paid` (`void` cancels). |
| `referrals` | A partner's referral code, its attribution window (7 / 15 / 30 days) and its own rate. |
| `payouts` | One partner, one period: gross, TDS under 194H, net, and the status (`pending → processing → completed`, `failed` releases the commissions again). |

Also in the same migration: partner payout details on `workspace_members`
(`bank_account_name`, `bank_account_number`, `bank_ifsc`, `upi_id`,
`default_commission_rate`), and on `products` the jewellery weight and the
making-charge configuration (`weight_grams`, `making_charge_mode`,
`making_charge_value`, `making_charge_percent`,
`making_charge_discount_percent`).

### Access

The tables are **service-role only**. RLS is on with no permissive policy for
`anon` / `authenticated`: this database is plain Postgres and has no `auth`
schema, so an `auth.uid()` policy cannot be written. The workspace check lives
in the API layer instead, where the session is validated anyway — the worker
API owns every read and write, and it scopes each query by `workspace_id`.

### Applying the migration

```bash
ssh oradb 'sudo -n -u postgres /usr/lib/postgresql/16/bin/psql -d postgres \
  -v ON_ERROR_STOP=1 --single-transaction -f -' \
  < supabase/migrations/20261201001_partnership_commissions.sql
```

`supabase/chitragupta-complete.sql` is generated from the live database — run
`supabase/dump-schema.sh` after any migration, never edit it by hand.

## The flow

1. A sale lands. `lib/commission.ts` picks the rule for that partner on that
   date (`selectCommissionRule`) and writes a `commission_entries` row at
   `pending`.
2. A referral conversion arrives with a code. `lib/referral.ts` checks the
   attribution window (and never credits the same sale twice), then writes the
   same kind of row with `source_type = 'referral'`.
3. An admin approves the entries; only approved entries are payable.
4. `lib/payout.ts` collects the approved, unreserved entries of one partner and
   period, deducts TDS 194H, and reserves the entries on the payout so the
   same commission can never be paid twice. The entries turn `paid` when the
   payout is marked `completed`.
5. `lib/reports.ts` rolls the ledger and the payouts into a partner-wise
   settlement report, as JSON or as a downloadable CSV.

## Gold pricing

`final price = (rate × weight × purity) + making charge (+ GST)`

- The rate is **rupees per gram of pure (24K) gold** and comes from
  `city_rates` (the legacy rates table).
- Purity comes from `lib/purity.ts`: `24K` 999‰, `22K` 916‰, `18K` 750‰,
  `14K` 585‰. `parsePurity` reads what a shop actually writes — `22K`,
  `91.6%`, `916`, `0.916`.
- The making charge is per gram, per item or a percent of the gold value, with
  an optional discount on the charge itself (`lib/making-charge.ts`).

## HTTP API

All routes are under `/api/v1/organizations/:org_id/partnership/` and go
through the usual auth + workspace membership middleware.

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/commissions` | The ledger. Filters: `partner_id`, `status`, `from`, `to`. |
| POST | `/commissions/:entryId/approve` | Approves one entry (or `entry_ids` in the body). |
| GET | `/rules` | Commission rules. |
| PUT | `/rules` | Create or update a rule. |
| GET | `/referrals` | Referral codes. |
| POST | `/referrals` | Create a code for a partner. |
| POST | `/referrals/click` | Stamp the click; the attribution window starts here. |
| POST | `/referrals/attribute` | Attribute a sale to a code and credit the partner. |
| GET | `/gold/rate` | The current city rate (`?city=`). |
| POST | `/gold/price` | Price a product (`product_id`) or a piece (`weight_grams`, `purity`). |
| GET | `/payouts` | Payout history. |
| POST | `/payouts` | Run a payout for a partner and period. |
| PATCH | `/payouts/:payoutId` | Move a payout along its lifecycle. |
| GET | `/reports/settlement` | The settlement report; `?format=csv` downloads it. |

## Tests

`npm run test:lib` (vitest) covers the modules, `npm run test:unit` (jest)
covers the worker. `npm test` runs both.

`lib/pricing.test.ts` and `lib/landing-claims.test.ts` are excluded from
`test:lib`: both broke in the 2026-11 consolidation (they assert the old
chitragupta API layout and the pre-consolidation landing copy) and are unrelated to
this work. Fix them with the consolidation follow-up, not here.
