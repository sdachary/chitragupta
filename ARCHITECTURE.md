# Architecture — Chitragupta

## Key Decisions
- **Frontend**: Next.js 16 (App Router, `output: 'export'`) — static export to Cloudflare Pages
- **API**: Hono + TypeScript in `api/` — Cloudflare Pages Functions advanced mode (`public/_worker.js`)
- **Single package.json** at repo root (repo layout option a: `api/` not `public/modules/`)
- **Tenant model**: `workspace_id` on `workspaces` (renamed from `businesses`), capability flags via `vertical` + `jsonb` overrides
- **Auth**: local DB-backed sessions (`api/utils/auth-local.js`) validated by Hono middleware; Better-Auth shared origin retired 2026-12-01
- **Database**: Postgres (Supabase) with RLS, schema `chitragupta` (dev: `chitragupta_dev`, PostgREST :3005)

## Data Flow
```
User (Next.js) → /api/v1/organizations/:org_id/* → Hono (public/_worker.js)
    → Supabase (RLS scoped by workspace_id) → JSON response
```
- Auth: opaque session token in the `chitragupta_token` cookie (hashed in `chitragupta.sessions`), workspace scope from `workspace_members`
- Capabilities: `GET/PUT /api/v1/organizations/:org_id/capabilities` (vertical + overrides)

## The browser never queries the database (KAN-125, 2026-12-02)
- **The rule:** the browser holds no database grant. `lib/supabase/client.ts` is an auth-only shim and `.from()` throws on purpose — every read and write goes through `lib/api-client.ts` (`api.get/post/put/patch/delete`), which calls the Hono API with the session token.
- **Why:** the `anon` role has no grant on the `chitragupta` schema, so browser-side PostgREST reads failed silently and the pages rendered empty states. The tenant key was wrong too (`merchant_profile` was left behind in the `bepara` schema; the live tables are keyed by `workspace_id`).
- **The API is the scope:** every handler filters on the caller's `workspace_id` and runs with the service role. Money is integer paise.
- **The profile is three tables:** `workspaces` (shop name) + the caller's `workspace_members` row (owner, email, phone) + `workspace_gst_config` (GSTIN, address). There is no `merchant_profile` row to keep in sync.
- **A bill is two rows written together:** `invoices` (document — number from the `next_invoice_number` RPC, lines as jsonb, paise columns) and `transactions` (ledger entry). If the document write fails, the ledger row is rolled back.
- **Handlers live in `api/business/handlers/`** (`dashboard`, `profile`, `parties`, `stock`, `admin-subscriptions`, `invoices`); the routes are registered in `api/business/routes.js` and the zod schemas in `api/utils/schemas.js`.
- **A migration that changes a table must end with `NOTIFY pgrst, 'reload schema';`** — PostgREST caches the schema, and without the notification the API keeps answering "Could not find the 'gstin' column of 'parties' in the schema cache".

## The API is the only writer (KAN-136, 2026-12-04)
- **The rule, enforced by grants:** `service_role` writes — it is the API's identity and it bypasses RLS. `anon` reads exactly three reference tables (`plan_limits`, `subscription_pricing`, `hsn_sac_codes`). `authenticated` holds nothing at all: no table, no sequence, no function. Every table has row-level security on, and the default privileges of `admin` and `postgres` give `service_role` everything and the browser roles nothing, so a table that appears tomorrow arrives with the same decision.
- **What it was:** `authenticated` held INSERT/UPDATE/DELETE/TRUNCATE on 28 of the 73 tables, and `TRUNCATE chitragupta.audit_logs` went through as that role. TRUNCATE ignores row-level security, so the policy was no defence. The browser's *code* had moved behind the API (KAN-125); the *grants* had not.
- **The API asks for the service role explicitly:** `getApiDb(env)` (`api/utils/supabase.js`) returns the service-role client or throws. A missing service key is a configuration error to report, not a reason to fall back to the anon key and hope.
- **The check:** `node scripts/grants-audit.js` (CI job `grants`) reads the schema of record and fails when a table, sequence or function has no explicit grant decision, when a browser role holds a write privilege, when a table has no RLS, or when a migration creates a function without an explicit `REVOKE` from PUBLIC.

## The ledger's columns are a contract (KAN-163, 2026-12-04)
- **The rule:** a handler writes the columns `chitragupta.transactions` has, and the schema of record (`supabase/chitragupta-complete.sql`) is the list. The direction is `type` (`income`, `expense`, `investment`, `withdrawal`, `settlement` — checked by the table), the date is `created_at`, the money is in paise as well as rupees (`amount_paise`, `taxable_value_paise`), and where the row came from is `metadata` (jsonb: `category`, `source`).
- **What it was:** the karma and vishwakarma handlers wrote `category`, `date` and `metadata` — none of which existed — so every karma task failed with "Could not find the 'category' column of 'transactions' in the schema cache". A handler that names a column the table does not have fails loudly; one that names a *type* the table does not allow fails at the check constraint. Both are the schema answering, which is the point.
- **The tenant comes from the middleware:** an org-scoped route carries `organizationContextMiddleware` (the workspace) and `organizationValidationMiddleware` (the caller's membership in it). Without them `organizationId` was `undefined` and the query failed with `invalid input syntax for type uuid: "undefined"`.
- **The machine-to-machine sync needs a configured workspace:** `MAIN_ORG_ID` names the workspace `/api/v1/karma/sync` and `/api/v1/vishwakarma/sync` write into. Without it they answer a configuration error; they never write to a workspace called "default".

## Integration Points
- **Supabase**: auth, database, RLS, consent records (schema `chitragupta`)
- **Cloudflare Pages**: static frontend (`out/`) + Worker (`dist/_worker.js`)
- **Cloudflare Workers**: `chitragupta-cron` (`workers/cron/`) — the background jobs (DPDP erasure, retention purge, recurring transactions, settlements, scheduled reports, session GC). Pages cannot have Cron Triggers, so the runner is a separate Worker; it calls the same `api/worker/` modules the API uses.
- **The erasure lives in the database** (`chitragupta.process_deletion_request`): one transaction, the person's own rows everywhere, and the books of the shops they *own* retained under a statutory hold (`chitragupta.retention_holds`, service_role-only) because GST and income-tax law require a business to keep them — 8 years, then `chitragupta.purge_expired_retentions` deletes them.
- **Auth storage**: Supabase (`chitragupta` schema); local sessions replace the retired Better-Auth origin

## Repo Structure
```
chitragupta/
├── api/                    # Hono API (was public/modules/)
│   ├── auth/               # auth routes & handlers
│   ├── business/           # core business logic (transactions, services, etc.)
│   ├── compliance/         # GST, TDS, e-invoice, e-waybill
│   ├── approvals/          # approval workflows
│   ├── dpdp/               # DPDP consent/grievance/deletion
│   ├── users/              # user settings, budgets, 2FA
│   ├── middleware/         # auth, org context, rate limits
│   ├── utils/              # shared utilities (supabase, errors, schemas, etc.)
│   └── worker/             # scheduled jobs, auth proxy
├── workers/cron/           # chitragupta-cron — the Cron-Triggered Worker
├── app/                    # Next.js App Router pages
│   ├── (authenticated)/    # dashboard, billing, purchase, parties, etc.
│   └── auth/               # login, signup, callbacks
├── components/             # React components (shadcn/ui + custom)
├── lib/                    # Frontend utilities (api-client, supabase client, pricing, etc.)
├── public/                 # Static assets + _worker.js entry point
│   └── _worker.js          # Hono app bootstrap
├── dist/                   # Worker build output (esbuild)
├── out/                    # Next.js static export output
├── tests/                  # Unit (worker) + visual (playwright) tests
└── package.json            # Single package.json for both frontend + worker
```

## Verticals & Capabilities
- `general`: transactions, services, invoices, budgets, approvals, settlements, recurring, compliance, dpdp, partners, reports
- `jewellery`: general + inventory, parties, purchases, sales, gst, ewaybill, tds, einvoice
- Per-workspace overrides in `workspaces.capabilities` (jsonb) — only diffs from preset stored

## Environments
- **Production**: `chitragupta.vayalabs.in` → Cloudflare Pages → `out/` + `dist/_worker.js`
- **Preview**: PR deployments → `out/` + `dist/_worker.js` (PostgREST-dev :3005 on `api.vayalabs.in/dev/rest/v1/*`)
- **Dev DB**: `chitragupta_dev` (separate database, not schema)

## Partnership features (KAN-116..122)
- Commission ledger, referral codes, gold weight/purity pricing, making charges, payouts and settlement reports
- Logic in `lib/commission.ts`, `lib/referral.ts`, `lib/calculation.ts`, `lib/purity.ts`, `lib/making-charge.ts`, `lib/payout.ts`, `lib/reports.ts` — all money in integer paise
- HTTP surface in `api/partnership/` (`/api/v1/organizations/:org_id/partnership/*`), tables in `chitragupta.commission_*` / `referrals` / `payouts` (service-role only, RLS on)
- Details: `docs/PARTNERSHIP.md`

## Deployment
```bash
npm run build    # next build + esbuild public/_worker.js → dist/_worker.js
# Cloudflare Pages auto-deploys on push to main
# Build command: npm run build
# Output directory: out/
```