# Deployment Guide

## Prerequisites

- Node.js 18+
- Wrangler CLI (`npm install -g wrangler`)
- Self-hosted PostgreSQL 16 on OCI VM Mumbai (`140.245.227.176:5432`) with PostgREST (port 3000); Better-Auth port 4000 retired 2026-12-01
- Cloudflare account

---

## Environment Variables

### Required (set as Cloudflare Pages secrets)

```bash
# Supabase
wrangler pages secret put SUPABASE_SERVICE_ROLE_KEY

# Transactional email (verification and password-reset mails)
wrangler pages secret put RESEND_API_KEY

# Cron (protects /api/v1/cron/generate-reports)
wrangler pages secret put CRON_SECRET

# Admin allow-list — comma-separated addresses. An address counts only after
# it has been verified (users.email_verified).
wrangler pages secret put ADMIN_EMAILS
```

> `SUPABASE_URL` and `SUPABASE_ANON_KEY` are non-sensitive and live in `wrangler.toml` `[vars]`. `SUPABASE_SERVICE_ROLE_KEY` is a secret and it is required: the API is the only writer to the database (KAN-136), so every call that touches tenant data goes out as the service role — a missing key is a configuration error, not a fallback to the anon key. Auth is local (`api/utils/auth-local.js`): opaque access + refresh tokens stored hashed in `chitragupta.sessions`, both in HttpOnly cookies. Email goes directly to Resend (`RESEND_API_KEY`) — the shared mail relay was retired 2026-12-01. `ORADB_URL` (the retired Better-Auth fallback) was deleted 2026-12-02.

### Non-sensitive (set in `wrangler.toml` `[vars]`)

| Variable | Default |
|----------|---------|
| `SUPABASE_SCHEMA` | `chitragupta` |
| `ENVIRONMENT` | `production` |
| `GST_PORTAL_PROVIDER` | *(unset — the GST portal is not connected)* |

### The machine-to-machine sync (KAN-163, KAN-166)

The sync writes a monthly summary into **one workspace**, and the credential
that allows it says which workspace: a key is minted for a workspace and may
only write into it. There is no global "main org" to configure and no KV
binding to remember — production had neither, so the sync could not work
(KAN-166).

**The credential** (`chitragupta.sync_keys`) is stored the way the session
tokens are: hashed, expiring, revocable by deleting the row. The plaintext is
returned **once**, when the key is minted. It used to live in a Cloudflare KV
namespace bound as `AUTH_KEYS`; production never had that binding, so the key
was minted on every request and the one handed to the caller failed the
moment it was used.

To turn the sync on:

1. Mint a key for the workspace that should receive the summary, with a
   logged-in session and that workspace's id:
   `GET /api/v1/sync/key?org_id=<workspace uuid>`
   (the caller's membership in the workspace is checked, like every other
   org-scoped route).
2. Give the key to the calling app: `Authorization: Bearer <key>`.
3. The app calls `POST /api/v1/karma/sync` or `POST /api/v1/vishwakarma/sync`.
   The key itself says where the row lands.

A key lives 30 days. `POST /api/v1/sync/rotate` (the holder of the key may
call it) issues a new one and leaves the old one valid for 7 more days, so a
running app is not cut off mid-sync. To revoke a key immediately, delete its
row from `chitragupta.sync_keys`.

### The GST portal (KAN-131, KAN-148)

`GST_PORTAL_PROVIDER` names the portal the API talks to. While it is unset the
portal is **not connected**: the e-invoice and e-way bill endpoints record the
request and say so — they never invent an IRN or an e-way bill number.

The provider itself is code (`api/compliance/gst-portal.js` holds the seam;
the provider module is registered under the name `GST_PORTAL_PROVIDER`
carries) and its credentials are secrets.

**Whose credentials (KAN-148).** The portal ties the GSTIN, the app key, the
password and the signing certificate to **one GSTIN**, so a deployment-wide
credential can only ever file for one shop — a second shop's invoice would be
signed with the first shop's certificate. The credentials are therefore stored
**per shop and per GSTIN**, in `chitragupta.workspace_gst_credentials`, with
the app key and the password **encrypted at rest** (AES-256-GCM, key in
`GST_CREDENTIALS_KEY`). The key never reaches the database: the database holds
ciphertext, the API holds the key, so a leaked database row is not a usable
credential.

The merchant enters them in **Settings → GST Portal Credentials**. The API
never sends them back.

**The signing certificate is never stored.** The owner decided (2026-12-04)
that we do not hold a customer's private signing key: our breach must not
become their filing breach. The certificate is supplied **with the filing**
(`certificate` + `certificate_password` in the request body), used for that
one call and written nowhere — not to the request row, not to the audit log.
The schema has no column for it, so a later migration cannot quietly put it
back.

**The deployment's own credential** (`GST_PORTAL_*`) still works, and still
means the deployment's own shop: it is used only for the GSTIN it was issued
for. That keeps a single-shop install working with no migration.

To store a credential, the deployment needs the master key:

```bash
wrangler pages secret put GST_CREDENTIALS_KEY     # 32 bytes, base64
openssl rand -base64 32
```

Without it, storing a credential answers `503 CONFIG_ERROR` — and nothing is
written.

**The official GST API (NIC/IRP)** — the provider that ships with the app
(`api/compliance/gst-providers/nic.js`). It needs the shop's GSTIN, the app
key, the password, and the private key of the digital certificate the GST
portal hands out.

The portal hands out a `.pfx` (PKCS#12) and **no runtime we run in can read
one** — Node does not either. Turn it into a PEM once, on a machine with
OpenSSL, and keep the passphrase:

```bash
openssl pkcs12 -in certificate.pfx -nocerts -out key.pem   # stays encrypted
base64 -w0 key.pem > key.pem.b64
```

`key.pem` keeps the `.pfx`'s password. For a shop whose credential is stored
in the database, the merchant pastes the PEM with the filing (the passphrase
with it); the deployment's own credential keeps it in the environment:

```bash
wrangler pages secret put GST_PORTAL_GSTIN
wrangler pages secret put GST_PORTAL_CLIENT_ID      # the app key
wrangler pages secret put GST_PORTAL_PASSWORD
wrangler pages secret put GST_PORTAL_CERTIFICATE_BASE64   # the PEM, base64
wrangler pages secret put GST_PORTAL_CERTIFICATE_PASSWORD
```

`GST_PORTAL_BASE_URL` is optional (default `https://api.gst.gov.in`).

To turn it on, set `GST_PORTAL_PROVIDER=nic` in `wrangler.toml` `[vars]`.

**What is verified and what is not.** The auth flow, the signing (a real RSA
key, verified against its public key), the request envelope, the parsing and
the retry are covered by tests against a stub. The payload shapes are written
from the published NIC/IRP API and **have not been run against the live
portal** — that needs the credentials above. The first live call is what will
confirm them; the seam keeps the blast radius to one file
(`api/compliance/gst-providers/nic.js`).

Credentials live in SOPS (`Work/.secrets/sops/`) and in the Pages
environment; never in the repo.

### KV Namespaces

Bindings are configured in the Cloudflare Pages dashboard (Functions → KV namespace bindings) — `wrangler.toml` does not use `[[kv_namespaces]]`.

| Binding | Purpose |
|---------|---------|
| `CACHE` | Response cache (`modules/utils/cache-service.js`) |

> The machine credential for the sync is **not** in KV: it lives in
> `chitragupta.sync_keys` (hashed), with the session tokens. Nothing in the
> product needs a KV binding that has to be remembered, and nothing in it
> breaks when one is forgotten.

> Rate limiting does **not** use KV. It is a per-isolate in-memory fixed
> window (`modules/middleware/rate-limit.js`): the free KV tier allows 1,000
> writes a day, which a rate limiter exhausts on its own.

---

## Build & Deploy

```bash
# 1. Install dependencies
npm install

# 2. Build (Vite frontend + esbuild worker)
npm run build

# 3. Deploy to Cloudflare Pages
npm run deploy
```

### Preview Deployments

```bash
# Deploy to preview environment
wrangler pages deploy dist --branch=staging
```

The preview environment points at the **dev** database
(`SUPABASE_URL=https://api.vayalabs.in/dev`), not at live. See
[ENVIRONMENTS.md](./ENVIRONMENTS.md).

---

## The cron Worker (`chitragupta-cron`)

Cloudflare Pages projects cannot have Cron Triggers — wrangler rejects a
Pages config that carries `[triggers] crons` ("Configuration file for Pages
projects does not support \"triggers\""), so the `scheduled()` export in
`public/_worker.js` is never dispatched. The background jobs (DPDP erasure
processing, recurring transactions, partnership settlements, scheduled
compliance reports, session GC) therefore run in a separate Worker:
`workers/cron/`.

```bash
# Build and deploy
npm run deploy:cron

# Secrets — never in wrangler.toml. The values live in sops
# (Work/.secrets/sops/chitragupta.env).
wrangler secret put SUPABASE_SERVICE_ROLE_KEY --config workers/cron/wrangler.toml
wrangler secret put RESEND_API_KEY          --config workers/cron/wrangler.toml
wrangler secret put CRON_SECRET             --config workers/cron/wrangler.toml
```

The schedule is `0 2 * * *` (02:00 UTC = 07:30 IST). To run the jobs now —
a deletion request a merchant is waiting on, a report before a meeting:

```bash
curl -X POST https://chitragupta-cron.<account>.workers.dev/run \
  -H "X-Cron-Secret: $CRON_SECRET"
```

There is no CI job for it yet — a Worker deploy needs a Cloudflare API token
with Workers Scripts permission in the GitHub Actions secrets, and none is set.
Deploy it by hand (`npm run deploy:cron`) until that token exists. The Pages
project now deploys from GitHub `main` (KAN-327); GitLab is no longer the source.

The job logic is not copied: the Worker calls `api/worker/scheduled-jobs.js`,
the same modules the API uses. The Pages API keeps its own cron-protected
route (`POST /api/v1/cron/generate-reports`) for report generation, and both
use the same `CRON_SECRET`.

One of those jobs is the retention purge: an erasure keeps a shop's invoices,
transactions and GST records for 8 years (GST Act s.36, Income-tax Act
s.38(1)(a)), without the person's identity, and the daily run deletes them
once the hold expires. The hold is `chitragupta.retention_holds` — a
service_role-only table, because the browser's database role can still write
`workspaces` directly and must not be able to forge a retention date.

---

## Database Migrations

Migrations live in `supabase/migrations/` and are applied by hand, in order,
against the live database:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/<file>.sql
```

Each file carries its own verification block. After applying one to live,
regenerate the schema of record and rebuild dev:

```bash
./supabase/dump-schema.sh   # runs where pg_dump can reach the database
./scripts/dev-reset.sh      # rebuilds the dev database from it
```

### The API is the only writer (KAN-136)

The database enforces it, not a convention:

| Role | May do |
|---|---|
| `service_role` | everything. It is the API's identity, and it bypasses RLS |
| `anon` | read `plan_limits`, `subscription_pricing`, `hsn_sac_codes`. Nothing else |
| `authenticated` | nothing at all in this schema |

Every table also has row-level security on, as the second line of defence, and
`service_role` is the only role the default privileges of `admin` and
`postgres` hand anything to — so a table that appears tomorrow arrives with
the same decision.

A new **function** is the exception PostgreSQL forces: the built-in default
gives every function `EXECUTE` for `PUBLIC`, and a schema-scoped default
privilege can only add to it. So a new function carries its decision in the
migration:

```sql
REVOKE ALL ON FUNCTION chitragupta.<name>(<args>) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.<name>(<args>) TO service_role;
```

`scripts/grants-audit.js` fails the build when one appears without it, or when
a table, sequence or function has no explicit grant decision.

See [APPLY_MIGRATIONS.md](./APPLY_MIGRATIONS.md) and
[ENVIRONMENTS.md](./ENVIRONMENTS.md).

---

## CI/CD Pipeline

**GitHub Actions** (`.github/workflows/ci.yml`) gates the code — it does not deploy.
It replaced `.gitlab-ci.yml` when the repo moved back to GitHub (KAN-327); the
four gates below run in one job. The manual browser/e2e jobs were not ported:

| Job | What it does | When |
|---|---|---|
| `check` | `npm run lint`, `npm test` (jest + vitest), `npm run build` | every merge request, every push to `main` |
| `contrast` | the WCAG AA audit of the design tokens (`scripts/contrast-audit.cjs`) — the plain pairs and the tinted boxes (`bg-x/10` with `text-x`) | same |
| `grants` | the database grants audit (`scripts/grants-audit.js`) — the API must be the only writer | same |
| `bundle-size` | the size of `out/` and the gzipped site JS | same |
| `a11y`, `lighthouse`, `visual` | browser audits (axe, Lighthouse, Playwright) | manual, non-blocking |
| `e2e`, `scale` | Playwright e2e and the load test | manual, needs credentials |

**Cloudflare Pages** deploys automatically from `main` (build command `npm run build`,
output `out`). There is no deploy job in CI: the old one targeted a mistyped project and
a `dist/` directory Pages does not use.

**The cron Worker** is deployed by hand — Pages cannot have cron triggers:

```bash
npm run build:cron && npx wrangler deploy --config workers/cron/wrangler.toml
```

### The merge-request flow

Every change goes in as a merge request, not a direct push to `main`:

```sh
git checkout -b feat/<what>
# …work; npm run check green…
git push -o merge_request.create -o merge_request.target=main \
  -o merge_request.title="<subject>" -o merge_request.description="<body>" \
  -o merge_request.remove_source_branch origin feat/<what>
```

There is a project access token in the workspace
(`Work/.secrets/sops/gitlab.env`, `GITLAB_TOKEN`), so the pipeline is watched
by id and the merge is done through the API — GitLab records the bot as the
merger:

```sh
curl -s -H "PRIVATE-TOKEN: $GITLAB_TOKEN" \
  "https://gitlab.com/api/v4/projects/89684165/merge_requests/<iid>/pipelines"
curl -s -X PUT -H "PRIVATE-TOKEN: $GITLAB_TOKEN" \
  "https://gitlab.com/api/v4/projects/89684165/merge_requests/<iid>/merge"
```

**Run the checks on node:22 before merging** — that is the Node the CI image uses:

```sh
nvm install 22 && nvm use 22
npm run lint && npm test && npm run build
node scripts/contrast-audit.cjs --fail-on-aa --project=chitragupta
node scripts/grants-audit.js
```

Node 24.9+ can `require(esm)`, so a missing `"type": "module"` hides itself locally and
fails in CI. The repo is ESM — `package.json` says so.

---

## Health Check

```bash
curl https://chitragupta.vayalabs.in/api/health
# Expected: {"ok":true}
```

The OpenAPI spec is at `/openapi.json`.

---

## Troubleshooting

| Issue | Solution |
|-------|----------|
| Build fails (esbuild) | Check worker bundles for imports of `cloudflare:*` modules |
| 500 on API routes | Verify `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set — the API writes as the service role, and the anon key can only read the three public reference tables |
| Auth fails (401) | Check `chitragupta.sessions` for the token hash and `api/auth/routes.js` — sessions are DB-backed, there is no signing secret; the shared Better-Auth origin is retired |
| KV errors | Verify KV namespace bindings in the Pages dashboard |
| Schema errors | Run migrations (`supabase db push`) |
| "Could not find the 'x' column of 'y' in the schema cache" | The handler names a column the table does not have, or PostgREST has not reloaded. Check the table in `supabase/chitragupta-complete.sql` first, then confirm the migration ended with `NOTIFY pgrst, 'reload schema';` |
| "invalid input syntax for type uuid" | A uuid reached the database where a uuid was not: either the route is missing `organizationContextMiddleware` (so `organizationId` is `undefined`) or a handler passed an object where an id belongs |
