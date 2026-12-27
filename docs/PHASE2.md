# Phase 2 — one product under the chitragupta brand

Phase 1 (issue #24) is done: price, trial, seller, rate limiter, anon lockdown, dev/live split.
This is the plan for Phase 2 (issue #25). It is written against the **live** schema on
2026-11-29, not against the sketch in the issue — several things turned out differently.

## What the estate actually looks like today

| Repo | Product | Frontend | API | Live at |
|---|---|---|---|---|
| `chitragupta` | partner/business bookkeeping | Vite SPA (`src/`, `index.html`) | Hono in `public/modules` (Pages advanced mode, `_worker.js`) | `chitragupta.vayalabs.in` |
| `legacy-jewellery` | jewellery accounting | **Next.js 16** (`output: 'export'`) | Hono Worker `legacy-jewellery-api-production` | `(retired domain)`, `(retired endpoint)` |
| `legacy-crm` | CRM / manufacturing | its own app | talks to PostgREST | `(retired domain)` |

Database (`postgres` on oradb): `chitragupta` 36 tables, `legacy-jewellery` 23, `legacy-crm` 16, `sadhan` 17,
`vishwakarma` 10. One database, five schemas.

## The three findings that changed the plan

**1. The tenant model is half-migrated and the two halves collide.**
`chitragupta` has *two* tenant nouns for one id space:

- `businesses` (6 rows) + `business_id` — the live one.
- `organizations` (**0 rows**) + `organization_id` — a vestige.

But `organization_id` is not empty: it is populated in 10 tables (audit_logs 40/40, budgets 3/3,
invoice_audit_log 6/6, invoice_sequences 1/1, invoices 6/6, organization_gst_config 1/1,
organization_invites 4/4, recurring_transactions 5/5, transactions 43/61, business_members 7/7) —
and **every one of those values is a `businesses.id`**. The code has been writing business ids
into the `organization_id` column, and `transactions` is split down the middle: 43 rows carry
`organization_id`, 18 carry `business_id`, none carry both, none carry neither.

So there is no data migration problem — there is one id space wearing two names.

**2. `organizations` is the only dead structure, and it duplicates live config.**
`organizations.plan_limit_transactions` and `organizations.plan_limit_members` duplicate the
`plan_limits` table that Phase 1 set to 25/day and 2 members. `organizations` has 0 rows and no
foreign keys point at it. It goes.

**3. The legacy-jewellery and legacy-crm schemas are a different product, not a copy of chitragupta.**
legacy-jewellery's 23 tables are jewellery accounting (`parties`, `stock`, `stock_batches`, `stock_variants`,
`gst_records`, `ewaybill_records`, `tds_records`, `sales_items`, `purchase_items`), keyed by
`merchant_id`/`merchant_profile`. legacy-crm's 16 tables are CRM/manufacturing (`customers`,
`products`, `sales_history`, `purchase_history`, `customer_ledger`), keyed by `profile_id`.
legacy-crm's tables hold real test data (audit_logs 28, consent_records 58, purchase_history 39) and
legacy-jewellery's hold almost none (merchant_profile 3, payment_orders 1).

This is exactly what the capability flags are for: one schema, two verticals, each workspace
declaring which of them it uses.

## Decisions

**One tenant key: `workspace_id`, one tenant table: `workspaces`.**
`businesses` → `workspaces`, `business_members` → `workspace_members`, `organization_invites` →
`workspace_invites`, `organization_gst_config` → `workspace_gst_config`. Every tenant table gets
`workspace_id`; the `organization_id` columns are dropped and the `organizations` table is
dropped. The `calculate_ownership_percentage` RPC takes `p_workspace_id`. The API's **wire**
vocabulary does not move — see §What the API contract keeps.

Renaming once, in the same migration that drops `organizations`, is the moment. The cost is
~500 mechanical identifier sites in `public/modules` and a regenerated schema dump; the test
suite covers it. **This is the one decision worth a veto** — if the owner prefers to keep
`business_id`, say so before the migration is applied to live.

**The migration was proven on a copy of live before it touched live.** `chitragupta_mig_test` was
a full `pg_dump` of the live schema with its data; the migration ran against it, the verification
block passed, both RPCs were exercised, and the invoice sequence was checked for continuity. The
live run is the same file, applied to the same data.

**`workspace_id` goes on tenant tables only — not literally every table.**
Three kinds of table do not get one, deliberately:

- *user-scoped*: `users`, `consent_records`, `deletion_requests`, `error_logs`, `grievances`,
  `pii_audit_log`, `user_totp_secrets`. A user can belong to several workspaces; a consent
  record belongs to the person, not to a tenant.
- *global*: `plan_limits`, `subscription_pricing`, `seller_config`, `hsn_sac_codes`,
  `consent_versions`, `wipe_guard`.
- *derived*: `webhook_deliveries` hangs off `webhook_endpoints`.

**Verticals and capabilities.**
`workspaces.vertical` ∈ `{general, jewellery}`; `workspaces.capabilities` is a jsonb map holding
this workspace's **overrides on the preset** — an empty map means exactly the preset. Presets live
in code (`public/modules/business/capabilities.js`), not in a table — they are product
configuration, and a table would only add a seed to drift.

```
general    transactions, services, invoices, budgets, approvals, settlements,
           recurring, compliance, dpdp, partners, reports
jewellery  the general set plus inventory, parties, purchases, sales,
           gst, ewaybill, tds, einvoice
```

Only the differences from the preset are stored, so a capability added to the preset later reaches
every workspace that did not explicitly opt out of it.

Every capability is included in the price — there are no add-ons.

Read and write: `GET`/`PUT /api/v1/organizations/:org_id/capabilities`. The `PUT` takes
`{ vertical?, capabilities? }` and is owner/admin only.

## What the API contract keeps

The **storage** renames; the **wire** does not. The URL namespace stays
`/api/v1/organizations/:org_id`, the context key stays `user.organizationId` / `user.organizations`,
and the response shape stays `{ id, role }`. Those are the contract the live SPA and the incoming
Next.js frontend both speak, and the SPA has 170 `organizationId` references. Renaming the contract
would mean touching code that is being deleted. The database speaks `workspace_id`; the API
translates.

The one leak was `payment_requests`, whose `select('*')` returns the tenant column. The admin
panel reads `business.name` first and only falls back to `business_id`, so nothing visible breaks;
the stale field name in `src/features/admin.ts` goes with the SPA.

## Order of work

The original plan put the frontend first, on the belief that the Vite SPA in `src/` "talks to the
old column names in 324 places". **That is wrong, and it was checked before the migration went
out:** `src/` never touches PostgREST and never names a database column. It calls the API over
`/api/v1/organizations/:org_id/...` and holds `organizationId` in localStorage. The API is the
only thing that names columns, so the rename is invisible to the SPA.

So the schema rename is **not** blocked by the frontend swap. The order is:

1. **Schema** — apply `20261129003_unify_workspace.sql` to `chitragupta_dev`, update
   `public/modules`, run the suite, apply to live and deploy in one coordinated step. ✅ done
2. **Frontend** — bring legacy-jewellery's Next.js 16 app into this repo, point it at the chitragupta API,
   and replace the Vite SPA. (`public/modules` is the API and stays where it is; see §Repo layout.)
3. **Fold in** legacy-jewellery's 23 tables, then legacy-crm's 16, into the `chitragupta` schema with
   `workspace_id`, under the capability flags.
4. **Redirects** — `(retired domain)` and `(retired domain)` → 301 → `chitragupta.vayalabs.in`.
5. **December wipe** — `scripts/reset-tenants.sql`, same day the GitHub Actions minutes reset so
   CI covers it. Second wipe on 2027-02-28.

## Pre-existing gaps the rename surfaced

Not caused by the rename, and not fixed by it — recorded so they are not lost. Every item below was
checked against the schema of record **as it was before the rename** and was already wrong.

**Five tables the API queries do not exist in the live schema** — `scheduled_reports` and
`report_history` (the Scheduled Reports feature in Settings), `user_invites`, `einvoices` and
`ewaybills` (the E-Invoice / E-Way Bill buttons). Their columns are named `workspace_id` now, so
they will be created correctly when they are.

**Columns the API names that the table has never had** — 19 distinct mismatches, found by
auditing every table and column the API touches against the live schema:

| table | the API writes/reads | the table has |
|---|---|---|
| `service_gst_config` | `gst_rate`, `is_inter_state`, `updated_at` | `tax_rate`, `tax_rate_paise` |
| `transactions` | `category`, `date` | — |
| `budget_alerts` | `category`, `amount_at_threshold`, `percentage` | — |
| `tds_tracking` | `notes` | — |
| `audit_logs` | `member_name`, `role`, `change_reason` | — |
| `grievances` | `expected_response` | — |
| `approval_requests` | `email` | — |
| `workspace_members` | `description` | — |

The `service_gst_config` one is the interesting one: the API speaks `gst_rate` consistently on
that table (six sites) and the table speaks `tax_rate`. `transactions.gst_rate` and
`workspace_gst_config.default_gst_rate` both exist and are used correctly — so the mismatch is
local to `service_gst_config`, and the fix is a decision (rename the column, or rename the API's
six sites) rather than a mechanical change. It is not touched here.

**Two handlers that could not have worked** — `listOrgUsersHandler` selected `user_type`, `status`
and `upi_id` from `users` (none of which exist) and filtered on a column that was always NULL;
`inviteOrgUserHandler` inserted into `user_invites`, a table that does not exist. Both are
rewritten against `workspace_members` and `workspace_invites` as part of this change, because the
migration dropped the column the first one depended on.

**One wrong column name** — `getMonitoringErrorsHandler` filtered `error_logs` on
`organization_id`; that table has always called it `org_id`. Fixed.

**`businesses.type`** holds `'partnership'` — a business-model label, not a product vertical. It
stays; `vertical` is a different thing and both columns coexist.

## Repo layout

The Next.js app cannot live at the repo root: Next copies `public/` into the static export, and
`public/modules` is the API source — it would be published as static files. Two ways out:

- **(a)** move the API from `public/modules` to `api/` and update the relative imports.
- **(b)** put the Next app in `web/` and leave `public/modules` alone.

(b) is less churn but gives the repo two package trees and two lockfiles. (a) keeps one
package.json, one lockfile, one `npm test`. **Preferred: (a)** — measure the import churn before
committing to it.

## What gets retired, and when

Nothing gets deleted. **Archive, not delete**, and only after the cohort has run:

- `legacy-jewellery` holds the live `legacy-jewellery-api-production` Worker source (10 deployable versions), the
  Cloudflare Pages project that owns `(retired domain)`, and the Next.js app that becomes the
  chitragupta frontend. Deleting it strands a production Worker with no source and no rollback.
- `legacy-crm` holds the Pages project that owns `(retired domain)` — the hostname has to keep
  answering 301 after the product moves, because the name now belongs to another company.
- Both are wiped of tenant data twice (December, 2027-02-28) with no ETL, so the old code is the
  only rollback if something breaks in the February cohort.

Sequence: cutover → 301s live → stop the Pages auto-deploys → archive both repos. Deletion, if
it is ever wanted, is a separate decision after March.

## Cutover checklist

- [x] `20261129003_unify_workspace.sql` applied to `chitragupta_dev`; schema of record regenerated
      (35 tables, `workspace_id` on 20 tenant tables, 20 foreign keys onto `workspaces`)
- [x] `public/modules` updated — 44 files, ~500 identifier sites; `npm run check` green
      (259 unit + 28 frontend)
- [x] Same applied to live in one window, app deployed immediately after
- [x] Capability flags readable and settable per workspace
      (`GET`/`PUT /api/v1/organizations/:org_id/capabilities`)
- [x] Next.js frontend in this repo, talking to the chitragupta API, replacing the Vite SPA
- [x] legacy-jewellery's 23 tables folded in under `workspace_id`; `vertical='jewellery'` preset (migration `20261129004_fold_legacy-crm_legacy-jewellery.sql`)
- [x] legacy-crm's 16 tables folded in under `workspace_id` (same migration)
- [ ] `(retired domain)` and `(retired domain)` answer 301 → `chitragupta.vayalabs.in` (Cloudflare Pages config)
- [ ] `scripts/reset-tenants.sql` run in December; again on 2027-02-28
- [ ] `legacy-jewellery` and `legacy-crm` repos archived (not deleted), Pages auto-deploys off
