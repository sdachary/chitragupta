# Deployment Guide

## Prerequisites

- Node.js 18+
- Wrangler CLI (`npm install -g wrangler`)
- Self-hosted PostgreSQL 16 on OCI VM Mumbai (`140.245.227.176:5432`) with GoTrue (port 9999) and PostgREST (port 3000)
- Cloudflare account

---

## Environment Variables

### Required (set as Cloudflare Pages secrets)

```bash
# Supabase
wrangler pages secret put SUPABASE_URL
wrangler pages secret put SUPABASE_ANON_KEY

# Auth
wrangler pages secret put JWT_SECRET  # Required — HMAC fallback for JWT verification
wrangler pages secret put JWT_REFRESH_SECRET

# SMTP for email invites
wrangler pages secret put SMTP_HOST
wrangler pages secret put SMTP_PORT
wrangler pages secret put SMTP_USER
wrangler pages secret put SMTP_PASSWORD
wrangler pages secret put SMTP_FROM
```

### Non-sensitive (set in `wrangler.toml` `[vars]`)

| Variable | Default |
|----------|---------|
| `SUPABASE_SCHEMA` | `chitragupta` |
| `ENVIRONMENT` | `production` |

### KV Namespaces

| Binding | ID | Purpose |
|---------|-----|---------|
| `AUTH_KEYS` | `49ffb8f9475b4920b7985c460793a29e` | EdDSA key storage |
| `CACHE` | `7161d251dfc142a6a66b92b84c5c71b6` | Rate limiting + caching |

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

---

## Database Migrations

```bash
# Push schema changes to Supabase
supabase db push

# Or apply manually
psql "postgresql://..." -f migrations/001_complete_schema.sql
```

---

## CI/CD Pipeline

```yaml
# .github/workflows/deploy.yml
name: Deploy
on:
  push:
    branches: [main]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm test
  deploy:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm run build
      - run: npm run deploy
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CF_API_TOKEN }}
```

---

## Health Check

```bash
curl https://chitragupta.pages.dev/api/health
# Expected: {"status":"ok","timestamp":"..."}
```

---

## Troubleshooting

| Issue | Solution |
|-------|----------|
| Build fails (esbuild) | Check worker bundles for imports of `cloudflare:*` modules |
| 500 on API routes | Verify `SUPABASE_URL` and `SUPABASE_ANON_KEY` are set |
| Auth fails (401) | Check JWT secrets match between auth service and worker |
| KV errors | Verify KV namespace bindings in `wrangler.toml` |
| Schema errors | Run migrations (`supabase db push`) |
