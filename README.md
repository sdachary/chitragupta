# Chitragupta

> **Complete GST Billing, Inventory & Compliance Platform for Indian Businesses**
> 
> From jewellery shops to trading firms and service providers — one clean ledger for billing, stock, settlements, GST/TDS, e-Invoice/e-Way Bill, and automated reporting.

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22.x-green.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue.svg)](https://www.typescriptlang.org/)
[![Cloudflare](https://img.shields.io/badge/Cloudflare-Pages-orange.svg)](https://pages.cloudflare.com/)

## 🎯 What is Chitragupta?

Chitragupta is a **unified business platform** built for how Indian businesses actually operate. It combines:

| Module | Description |
|--------|-------------|
| **GST Billing** | Professional invoices, per-line tax slabs (0–28%), CGST/SGST/IGST auto-calc, PDF download |
| **Live Inventory** | Real-time stock, variants (karat/weight/making for jewellery, batch/serial for trading), low-stock alerts |
| **Partner Settlements** | Dual-ledger (operational + profit), auto-schedules, Quick Settle, multi-party profit sharing |
| **GST/TDS Compliance** | GSTR-1/3B, TDS 194C/194H/194I/194J, Form 26Q/27Q, HSN/SAC master, GSTIN validation |
| **e-Invoice/e-Way Bill** | IRN generation/cancellation, e-Way Bill, signed QR codes — all from invoice screen (Beta) |
| **Reports & Analytics** | Dashboard charts, P&L, partner summary, stock valuation, tax summaries, custom reports |
| **Scheduled Reports** | Cron-based automation (daily/weekly/monthly/quarterly), history with error tracking |
| **Webhooks** | Outgoing (HMAC-SHA256, retry/backoff) + incoming endpoints, delivery logs |
| **Approval Workflow** | Multi-level requests (expense/purchase/payment/journal/settlement), audit trail |
| **Phone OTP / 2FA** | TOTP authenticator + SMS OTP for login security |
| **Data Control** | One-click full backup (JSON/Excel), DPDP consent, no lock-in |

## 🏪 Vertical Presets

Choose at signup — auto-configures GST rates, HSN codes, invoice format, reports:

| Vertical | Key Features |
|----------|--------------|
| **Jewellery** (default) | Karat/weight/making variants, hallmark tracking, gold rate integration, old gold exchange, FIFO stock valuation |
| **Trading/Wholesale** | Batch/serial tracking, multi-unit pricing, party credit limits, salesman commissions, godown-wise stock, LR/GR tracking |
| **Services/Professional** | Time-based billing, retainer invoices, project-wise P&L, TDS auto-calc, GSTR-1 services, professional receipts |

## 🚀 Quick Start

```bash
# Clone & install
git clone https://github.com/sdachary/chitragupta.git
cd chitragupta
cp .env.example .env
npm install

# Start dev server (Next.js + Hono worker)
npm run dev

# Run checks
npm run check   # lint + test + build
```

## 📋 Commands

| Command | Action |
|---------|--------|
| `npm run dev` | Start dev server (Next.js + worker) |
| `npm run build` | Production build |
| `npm run lint` | ESLint check |
| `npm run test` | Unit tests (Jest) |
| `npm run check` | lint + test + build (CI gate) |
| `npm run test:go` | Go tests (`go test ./...`) |
| `npm run deploy` | Build the production Docker image |

## 🏗 Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                 Cloudflare Worker (chitragupta)             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐      │
│  │  Next.js 16  │  │  Hono API    │  │  Cron jobs   │      │
│  │  (App Router)│  │  (Edge)      │  │  0 2 * * *   │      │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘      │
└─────────┼─────────────────┼─────────────────┼──────────────┘
          │                 │
          ▼                 ▼
    ┌─────────────┐  ┌─────────────┐
    │  Supabase   │  │  Local      │
    │  (Postgres) │  │  sessions   │
    │  chitragupta│  │  (origin    │
    │  schema     │  │  retired)   │
    └─────────────┘  └─────────────┘
```

**Stack (KAN-455, free-tier Cloudflare Worker):**
- **Frontend**: Next.js 16 (App Router, React 18, TypeScript), static export to `out/`
- **Backend**: Hono on Cloudflare Workers (`public/_worker.js`, `api/**/*.js`); the completed Go port (`api/**/*.go`, `main.go`, `Dockerfile`) stays in-repo as an optional native backend
- **Database**: PostgreSQL on `oradb`, `chitragupta` schema
- **Auth**: Local DB-backed sessions (`chitragupta.sessions` → HttpOnly cookies → `api/middleware`)
- **Cron**: Cloudflare Cron Trigger `0 2 * * *` (`/run` manual trigger with `X-Cron-Secret`)
- **Deploy**: `npm run deploy` (single Worker with assets + API + cron), CI promotes on push to `main`

## 📖 Documentation

| Document | Audience | Description |
|----------|----------|-------------|
| [USER_GUIDE.md](docs/USER_GUIDE.md) | **Merchants/End-users** | Complete feature guide, tasks, troubleshooting |
| [PRICING.md](docs/PRICING.md) | All | Plan details, internal config, trial logic |
| [SECURITY.md](docs/SECURITY.md) | All | Security practices, vulnerability reporting |
| [SELLER.md](docs/SELLER.md) | Finance | Seller of record, GST treatment, invoicing |
| [DEPLOYMENT.md](docs/DEPLOYMENT.md) | DevOps | Cloudflare Worker, Supabase, env vars, secrets |
| [ENVIRONMENTS.md](docs/ENVIRONMENTS.md) | DevOps | Prod/preview/local env configs |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Developers | System design, data flow, boundaries |
| [DESIGN.md](DESIGN.md) | Designers | Design system, tokens, motion grammar, components |
| [AGENTS.md](AGENTS.md) | AI Agents | Session protocol, delegation, sources of truth |

## 🔐 Security & Compliance

- **TLS 1.3** everywhere, **AES-256** at rest (hosted DB)
- **Opaque session tokens** stored hashed in `chitragupta.sessions` — revocable, rotated refresh tokens, no signing secret
- **RLS** on every table — org-scoped data isolation
- **Rate limiting** on auth/API endpoints
- **CSP headers**, no hardcoded secrets client-side
- **DPDP Act** compliant — consent at signup, withdraw anytime
- **Vulnerability reporting**: hello@vayalabs.in (24h ack, 7d assessment, 30d fix)

## 💰 Pricing

| Plan | Monthly | Annual | Transactions | Members | Includes |
|------|---------|--------|--------------|---------|----------|
| **Trial** | ₹0 | ₹0 | 25/day × 14 days | 2 | GST billing, inventory, CSV import, reports, e-Invoice/e-Way Bill (Beta) |
| **Paid** | ₹999 | ₹9,999 | Unlimited | Unlimited | Everything + TDS, API, webhooks, scheduled reports, approvals, priority support |

**Both prices GST-inclusive (18%). Annual = 10 months paid + 2 free.**

## 🌐 Live

- **Production**: https://chitragupta.vayalabs.in
- **API**: https://chitragupta.vayalabs.in/api/v1/*
- **API Docs**: `/docs` (Swagger), `/scalar` (Scalar), `/openapi.json`

## 🤝 Contributing

1. Fork → feature branch → PR
2. `npm run check` must pass (lint + test + build)
3. Follow [DESIGN.md](DESIGN.md) for UI, [AGENTS.md](AGENTS.md) for protocol
4. No unrequested abstractions, stdlib first, delete over add

## 📄 License

Apache License 2.0 — see [LICENSE](LICENSE). Business-friendly, permissive.
