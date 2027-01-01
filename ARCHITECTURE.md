# Architecture — Chitragupta

## Key Decisions
- **Frontend**: Next.js 16 (App Router, `output: 'export'`) — static export to the Worker's Static Assets
- **API (KAN-455)**: managed Hono/Cloudflare Worker (`public/_worker.js`, `api/**/*.js`) serving the REST API, static export (`out/`) and cron. The Go port (`api/**/*.go`, `main.go`, `Dockerfile`) is complete and deduplicated but parked as an optional native backend (Cloudflare Containers require Workers Paid).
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

## The accent colours have to clear AA everywhere they are painted (KAN-158, 2026-12-04)
- **The rule:** an accent colour (`--primary`, `--destructive`) is read as text on the neutral surfaces **and** inside its own 10% box (`bg-primary/10` with `text-primary`, `bg-destructive/10` with `text-destructive` — the badges and the error boxes). Every one of those combinations has to clear 4.5:1, in both themes. The dark emerald had to get brighter (`oklch(0.58 0.12 162)` → `oklch(0.64 0.12 162)`) and the light red had to get darker (`oklch(0.55 0.245 27.325)` → `oklch(0.47 0.22 27.325)`) — the direction depends on the surface, not on taste.
- **The gate measures the tinted boxes too.** `scripts/contrast-audit.cjs` takes an `alpha` on a pair: the background is that colour at that opacity over the surface, which is what the browser paints. Without it the audit measured the surface and never the box, and the error boxes — the most common error surface in the product — were under AA in light mode (4.25:1 on the card) with the gate green.
- **Why it matters:** a colour that only fails inside a box is a colour the user reads at the moment they have already hit a problem.

## The API is the only writer (KAN-136, 2026-12-04)
- **The rule, enforced by grants:** `service_role` writes — it is the API's identity and it bypasses RLS. `anon` reads exactly three reference tables (`plan_limits`, `subscription_pricing`, `hsn_sac_codes`). `authenticated` holds nothing at all: no table, no sequence, no function. Every table has row-level security on, and the default privileges of `admin` and `postgres` give `service_role` everything and the browser roles nothing, so a table that appears tomorrow arrives with the same decision.
- **What it was:** `authenticated` held INSERT/UPDATE/DELETE/TRUNCATE on 28 of the 73 tables, and `TRUNCATE chitragupta.audit_logs` went through as that role. TRUNCATE ignores row-level security, so the policy was no defence. The browser's *code* had moved behind the API (KAN-125); the *grants* had not.
- **The API asks for the service role explicitly:** `getApiDb(env)` (`api/utils/supabase.js`) returns the service-role client or throws. A missing service key is a configuration error to report, not a reason to fall back to the anon key and hope.
- **There is no anon client left in the API (KAN-164):** the pattern `getSupabaseAdmin(env) || getSupabase(env)` was in 169 places across 50 files, and `getSupabaseAdmin` returns null when the service key is missing — so a missing credential quietly turned every one of those queries into an anon query, which can only read three public reference tables. A membership lookup that failed that way was answered "you do not belong to this organization". The fallback is gone, the anon client is deleted, and a test scans the whole API so it cannot come back one file at a time.
- **The check:** `node scripts/grants-audit.js` (CI job `grants`) reads the schema of record and fails when a table, sequence or function has no explicit grant decision, when a browser role holds a write privilege, when a table has no RLS, or when a migration creates a function without an explicit `REVOKE` from PUBLIC.

## The ledger's columns are a contract (KAN-163, 2026-12-04)
- **The rule:** a handler writes the columns `chitragupta.transactions` has, and the schema of record (`supabase/chitragupta-complete.sql`) is the list. The direction is `type` (`income`, `expense`, `investment`, `withdrawal`, `settlement` — checked by the table), the date is `created_at`, the money is in paise as well as rupees (`amount_paise`, `taxable_value_paise`), and where the row came from is `metadata` (jsonb: `category`, `source`).
- **What it was:** the karma and vishwakarma handlers wrote `category`, `date` and `metadata` — none of which existed — so every karma task failed with "Could not find the 'category' column of 'transactions' in the schema cache". A handler that names a column the table does not have fails loudly; one that names a *type* the table does not allow fails at the check constraint. Both are the schema answering, which is the point.
- **The tenant comes from the middleware:** an org-scoped route carries `organizationContextMiddleware` (the workspace) and `organizationValidationMiddleware` (the caller's membership in it). Without them `organizationId` was `undefined` and the query failed with `invalid input syntax for type uuid: "undefined"`.
- **The machine credential is scoped to a workspace, and it lives in the database:** a key is minted for one workspace (`GET /api/v1/sync/key?org_id=…`, session and membership checked) and may only write into it, so there is no global "main org" to configure. It is stored the way the session tokens are — hashed, expiring, revocable by deleting the row — so nothing in the product depends on a KV binding that a deployment can forget. The plaintext is returned once, when the key is minted.
- **A foreign key is part of the contract too:** `transactions.partner_id` points at `workspace_members` (the partner who receives the money), so a caller who sends a *user* id has to be resolved to that org's member row first. Writing the raw id made every karma payout fail with a foreign key violation — a 400 that said "transactions" and not "the worker is not a member of this org". A worker who is not a member gets no partner: the payout still belongs in the ledger, and the worker id stays in `metadata`.
- **A missing configuration is a configuration error, not a silent fallback:** the credential used to live in a KV namespace bound as `AUTH_KEYS`, and production never had that binding — the key was minted on every request, so the key handed to the caller failed the moment it was used. A credential that cannot work is worse than no credential: it looks like it works.

## A customer of the shop can be erased too (KAN-137, 2026-12-04)
- **The rule:** the shop keeps the invoice (GST Act s.36 — 72 months; Income-tax Act s.38(1)(a) — 8 years) and the customer inside it is replaced by a tombstone: the number, the amounts, the tax and the date stay; the name becomes `Erased customer` and the phone, email, PAN and GSTIN become NULL. Free text that carries the name (`invoices.items`, `transactions.description`, `sales_history.notes`) is scrubbed.
- **What it was:** the owner's erasure (KAN-135) handles the *account holder*. A customer has no account, so there is no `users` row and nothing touched them — their name, phone, email, PAN and GSTIN sat in `parties`, `customers`, `customer_ledger`, `invoices`, `transactions`, `payment_logs`, `sales_history` and `sales_transactions`, with no route to erasure at all.
- **The sweep lives in the database** (`chitragupta.process_customer_erasure`): one transaction, so a half-erased customer is impossible, and the rule about *which rows belong to the customer* is decided by the ledger rather than by the caller. The API deletes no row itself.
- **A name is not an identity.** "Ramesh Kumar" is not an identity and a shop has more than one of them, so a request needs an anchor — a phone, an email, a GSTIN or a PAN. The anchor finds the shop; the shop's own records say who the customer is.
- **Two ways in, one way through.** The customer asks (`POST /api/v1/dpdp/customer-erasure`, no account) and the answer is the same whether or not we hold records — an answer that differed would be a way of finding out who shops where. A verification link goes to an address **the shop already holds**, never to one the caller typed in, and the click is the proof. Or the shop asks on the customer's behalf (`POST /api/v1/organizations/:org_id/customer-erasure`): the shop is the data fiduciary, it verifies the customer however it likes, and the record says who vouched.
- **The evidence is the request.** `chitragupta.customer_erasure_requests` says who asked, how they were verified and what was anonymised; `chitragupta.customer_erasure_rows` is one row per record touched. When the sweep completes, the request's identifiers are redacted — the request row must not be the one place the personal data survives.
- **What it cannot do:** the ledger's entries carry no customer id, so a shop with two customers of the same name cannot tell them apart; the sweep anonymises both and records every row it touched. The tax values stay, so the books are still right — only the names are gone. **Fixed by KAN-171, below.**

## A row knows which customer it is for (KAN-171, 2026-12-04)
- **The rule:** the ledger carries the customer's **id**, not only their name (`invoices.customer_id`, `transactions.customer_id` → `parties(id)`, `ON DELETE SET NULL` — the invoice must outlive the party, because the law requires the shop to keep it). The name is what the bill prints; the id is what tells two customers of the same name apart.
- **Why it was not there:** the billing page already picked the customer from the `parties` list — it sent `selectedParty.name` and threw `selectedParty.id` away. The same name-based link was in the party page (*"party link is still by name, like it was before"*).
- **The id comes from the browser, so it is checked against the shop** before it is stored (`api/utils/customer.js`): a customer of another shop must never be linked to this shop's bill, and a supplier is not a customer. One query for a batch, not one per row.
- **The sweep matches the id first.** A row that names its customer is anonymised because it *is* that customer's row; the other Ramesh's row is left alone. A row with no id — written before the column existed — is anonymised by name and counted apart (`invoices_exact` / `invoices_by_name`), so an unattributable row is **measured, not hidden**. The backfill links a legacy row only where the name is **unique** in the shop: it never guesses.
- **The anchor resolves the customer, and the first anchor that resolves wins** (`chitragupta.customer_erasure_customer_ids`): the phone, the GSTIN and the PAN sit on the customer's own record; the email sits on their invoice. Resolving two anchors that disagree would erase two people.
- **The verification link goes to the address the shop holds for *that* customer.** With two customers of one name, the old lookup could pick the other one's invoice — and the link would have let the wrong person confirm the erasure. A link to the wrong person is worse than no link: without one, the shop attests the erasure instead.
- **What it still cannot do:** free text (`invoices.items`, `transactions.description`) is scrubbed by word, so a note that says "repair for Ramesh" is scrubbed for every Ramesh — a column cannot fix prose. A walk-in has no customer, so it is not erasable (nobody asked to erase a walk-in).

## The GST portal credentials belong to the shop (KAN-148, 2026-12-04)
- **The rule:** the portal ties the GSTIN, the app key, the password and the signing certificate to **one GSTIN**, so a deployment-wide credential can only ever file for one shop. The provider used to read all four from the deployment environment (`GST_PORTAL_*`), which made it a single-shop install: a second shop's invoice would be signed with the first shop's certificate, and the portal would refuse it — correctly, but only after we sent it. The credentials now live **per shop and per GSTIN** (`chitragupta.workspace_gst_credentials`), with the app key and the password **encrypted at rest** (AES-256-GCM, key in `GST_CREDENTIALS_KEY`). The key never reaches the database: the database holds ciphertext, the API holds the key.
- **The guard is at the signing point.** A bill is filed under its own seller GSTIN, so the credential has to be that GSTIN's credential. The provider refuses a mismatch (`PORTAL_CREDENTIAL_MISMATCH`) before it sends anything. The deployment's own credential is still honoured, but only for the GSTIN it was issued for — the single-shop install keeps working with no migration.
- **We never hold a customer's private signing key.** The owner's call (2026-12-04): our breach must not become their filing breach. The certificate is supplied **with the filing**, used for that one call and written nowhere — not to the request row, not to the audit log — and the schema has no column for it, so a later migration cannot quietly put it back.
- **The secrets are separate from the shop's GST config on purpose.** `workspace_gst_config` is read with `select('*')` by the profile handlers and handed to the browser, so a secret must never live in it. The API never sends a stored credential back; the merchant who forgot it asks the GST portal for a new one.
- **What is not done yet:** the paste box for the per-filing certificate is not in the compliance page. It comes with the live portal work (KAN-131), because until the wire format is confirmed against the live portal, a dialog that promises an IRN is a promise we cannot keep. The API already accepts the certificate with the filing.

## Integration Points
- **Supabase**: auth, database, RLS, consent records (schema `chitragupta`)
- **Cloudflare Worker** (`chitragupta`): one deployment serves everything — the static frontend (`out/`, via the `ASSETS` binding), the API (`dist/_worker.js`, from `public/_worker.js`) and the background jobs (DPDP erasure, retention purge, recurring transactions, settlements, scheduled reports, session GC) on the `0 2 * * *` Cron Trigger. The jobs call the same `api/worker/` modules the API uses. KAN-328 replaced the Pages project plus the separate `chitragupta-cron` Worker, which existed only because Pages cannot have Cron Triggers.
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
- **Production**: `chitragupta.vayalabs.in` → the `chitragupta` Worker → `out/` (assets) + `dist/_worker.js` (API + cron)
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
# GitHub Actions deploys the Worker on push to main (npm run build + wrangler deploy)
# Worker: chitragupta — assets out/, API dist/_worker.js, cron trigger 0 2 * * *
```