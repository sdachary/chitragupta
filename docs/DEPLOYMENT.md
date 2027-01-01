# Deployment Guide

## Current: Go server (KAN-455 cutover)

The API and scheduled jobs now run as a native Go binary (`main.go`), serving the
Next.js static export from `out/`. `public/_worker.js` and `wrangler.toml` were
removed with the Cloudflare Worker deployment.

```bash
# Build the container (frontend export + Go server)
npm run deploy   # docker build -t chitragupta .

# Or run locally against PostgreSQL
npm run build
export DATABASE_URL="postgres://user:pass@host:5432/chitragupta?sslmode=require"
export SUPABASE_SCHEMA=chitragupta
export CRON_SECRET="..."            # protects POST /run
export ALLOWED_ORIGINS="https://chitragupta.vayalabs.in"
go run .                            # listens on :8080 (PORT override)
```

Required runtime env: `DATABASE_URL`, `SUPABASE_SCHEMA`, `CRON_SECRET`,
`ADMIN_EMAILS`, `RESEND_API_KEY`, `GST_CREDENTIALS_KEY`. The server exposes
`/api/health`, `/api/ready`, `POST /run` (X-Cron-Secret), all `/api/v1/*` routes,
and runs scheduled jobs daily at 02:00 UTC (single replica; use external cron
calling `/run` for multiple replicas).

---

## Historical: Cloudflare Worker (pre-KAN-455)

Everything below describes the retired Hono/Cloudflare Worker deployment and is
kept only for migration reference.

## Prerequisites

- Node.js 18+
- Wrangler CLI (`npm install -g wrangler`)
- Self-hosted PostgreSQL 16 on OCI VM Mumbai (`140.245.227.176:5432`) with PostgREST (port 3000); Better-Auth port 4000 retired 2026-12-01
- Cloudflare account

---

## Environment Variables

### Required (set as Worker secrets)

```bash
# Supabase
wrangler secret put SUPABASE_SERVICE_ROLE_KEY --name chitragupta

# Transactional email (verification and password-reset mails)
wrangler secret put RESEND_API_KEY --name chitragupta

# Cron (protects /api/v1/cron/generate-reports and /run)
wrangler secret put CRON_SECRET --name chitragupta

# Admin allow-list — comma-separated addresses. An address counts only after
# it has been verified (users.email_verified).
wrangler secret put ADMIN_EMAILS --name chitragupta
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
wrangler secret put GST_CREDENTIALS_KEY --name chitragupta   # 32 bytes, base64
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
wrangler secret put GST_PORTAL_GSTIN --name chitragupta
wrangler secret put GST_PORTAL_CLIENT_ID --name chitragupta      # the app key
wrangler secret put GST_PORTAL_PASSWORD --name chitragupta
wrangler secret put GST_PORTAL_CERTIFICATE_BASE64 --name chitragupta   # the PEM, base64
wrangler secret put GST_PORTAL_CERTIFICATE_PASSWORD --name chitragupta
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

Credentials live in SOPS (`Work/.secrets/sops/`) and in the Worker's secrets;
never in the repo.

### KV Namespaces

Bindings are configured on the Worker in the Cloudflare dashboard
(Workers → `chitragupta` → Settings → Bindings) — `wrangler.toml` does not use
`[[kv_namespaces]]`.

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

# 2. Build (Next.js static export + esbuild worker bundle)
npm run build

# 3. Deploy the Worker (assets + API + cron)
npm run deploy
```

### Preview deployments (KAN-25)

There is no second Worker. A pull request uploads a **preview version of the
same Worker** with a dev-database secret override and a preview alias:

```bash
printf '{"SUPABASE_URL":"https://api.vayalabs.in/dev"}' > /tmp/preview-secrets.json
npx wrangler@4.165.0 versions upload \
  --preview-alias "pr-<number>" \
  --secrets-file /tmp/preview-secrets.json \
  --var ENVIRONMENT:staging --keep-vars \
  --message "PR <number> <sha>"
# https://pr-<number>-chitragupta.sdachary-582.workers.dev
```

`--secrets-file` is additive: the override lives on that version only, so
production secrets and traffic are untouched until a version is promoted. CI
runs this on PRs from this repo and verifies `/api/health` reports
`"environment":"staging","database":"dev"` and `/api/ready` reports
`"db":true`. See [ENVIRONMENTS.md](./ENVIRONMENTS.md) for the dev database.

---

## One Worker: site + API + cron (KAN-328)

`chitragupta` is a **Worker with Static Assets**, not a Pages project plus a
separate cron Worker. The root `wrangler.toml` sets `main = "dist/_worker.js"`,
`[assets] directory = "out"`, and `[triggers] crons = ["0 2 * * *"]`. The same
bundle serves the static site (`env.ASSETS.fetch`), every `/api/*` route, and
the scheduled jobs (`scheduled()` → `api/worker/scheduled-jobs.js`). The old
`chitragupta-cron` Worker and `workers/cron/` are gone — one entry point,
`public/_worker.js`, one deployment.

Deploy is automatic on push to GitHub `main`: the `deploy` job in
`.github/workflows/ci.yml` runs `npm run build`, writes `out/.assetsignore`
(without it Wrangler refuses to upload the server-side `_worker.js` as a
public asset), uploads a Worker version with `wrangler versions upload`, then
promotes it with `wrangler versions deploy` (both pinned to Wrangler 4.165.0).
The two-step path and pin are deliberate: on 2026-12-15 the one-step
`wrangler deploy` and Wrangler 4.168.0 both returned Cloudflare API 10013 on
the deploy endpoint, while uploading and promoting with 4.165.0 worked.
The Cloudflare credentials come from the repository's Actions secrets — never
from the code.

Secrets are set once on the Worker from `Work/.secrets/sops/` with
`wrangler secret put <NAME> --name chitragupta` (or the Cloudflare API); they
are not in `wrangler.toml`. The non-secret `[vars]` are in that file.

### Hostnames

| Hostname | What it is |
|---|---|
| `chitragupta.sdachary-582.workers.dev` | the Worker's own address |
| `chitragupta-staging.vayalabs.in` | a Worker custom domain — the cutover check |
| `chitragupta.vayalabs.in` | the production hostname |

A **Worker custom domain** is not a DNS record you write yourself: Cloudflare
creates and owns the DNS record and the certificate, and the API refuses a
hostname that already has an externally managed record:

```
Hostname 'chitragupta.vayalabs.in' already has externally managed DNS records
(A, CNAME, etc). Delete them first or try a different hostname.
```

So the production cutover is: delete the old DNS record for the hostname, then
`PUT /accounts/<account>/workers/domains` with
`{"hostname": "chitragupta.vayalabs.in", "zone_id": "<zone>", "service": "chitragupta"}`.
Doing it in the other order takes the hostname down (a Pages project and a
Worker cannot both own it).

The schedule is `0 2 * * *` (02:00 UTC = 07:30 IST). To run the jobs now —
a deletion request a merchant is waiting on, a report before a meeting:

```bash
curl -X POST https://chitragupta.vayalabs.in/run \
  -H "X-Cron-Secret: $CRON_SECRET"
```

The API also keeps its cron-protected route
(`POST /api/v1/cron/generate-reports`) for report generation; both use the
same `CRON_SECRET`.

### What is not deployed any more

No Pages project and no second Worker. The Pages project gave every branch a
preview deployment (`<branch>.chitragupta-gh.pages.dev`); Workers have no
branch equivalent, which is why previews were dropped in KAN-328. KAN-25
restored them as **unpromoted versions of the one Worker** (see Preview
deployments above), not as a `chitragupta-staging` Worker or custom domain.
The Cloudflare API token here can write Workers but has no DNS write scope, so
a new hostname would need owner dashboard action; the `workers.dev` alias URL
needs none.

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

**GitHub Actions** (`.github/workflows/ci.yml`) replaced `.gitlab-ci.yml` when the
repo moved back to GitHub (KAN-327). The `gates` job runs the four checks below
in one job (npm ci once); the manual browser/e2e jobs were not ported:

| Step | What it does | When |
|---|---|---|
| lint/test/build | `npm run lint`, `npm test` (jest + vitest), `npm run build` | every PR and push to `main` |
| contrast | WCAG AA audit of the design tokens (`scripts/contrast-audit.cjs`) | same |
| grants | database grants audit (`scripts/grants-audit.js`) — the API must be the only writer | same |
| bundle size | size of `out/` and the gzipped site JS | same |

The `deploy` job runs only on push to `main`, after `gates`: it builds, writes
`out/.assetsignore` so the server bundle is not published, and runs
`npx wrangler deploy` to the single Worker (KAN-328).

### The pull-request flow

Work happens on a branch and lands through a GitHub pull request, not a direct
push to `main`:

```sh
git checkout -b feat/<what>
# …work; npm run lint && npm test green…
git push -u origin feat/<what>
gh pr create --base main --fill
gh pr checks --watch
gh pr merge --squash --auto
```

GitLab is gone (project and token deleted 2026-12-08 after the verified move);
no deployment or merge flow uses it.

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
| KV errors | Verify KV namespace bindings on the Worker in the Cloudflare dashboard |
| Schema errors | Run migrations (`supabase db push`) |
| "Could not find the 'x' column of 'y' in the schema cache" | The handler names a column the table does not have, or PostgREST has not reloaded. Check the table in `supabase/chitragupta-complete.sql` first, then confirm the migration ended with `NOTIFY pgrst, 'reload schema';` |
| "invalid input syntax for type uuid" | A uuid reached the database where a uuid was not: either the route is missing `organizationContextMiddleware` (so `organizationId` is `undefined`) or a handler passed an object where an id belongs |
