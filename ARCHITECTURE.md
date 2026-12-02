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

## Integration Points
- **Supabase**: auth, database, RLS, consent records (schema `chitragupta`)
- **Cloudflare Pages**: static frontend (`out/`) + Worker (`dist/_worker.js`)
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