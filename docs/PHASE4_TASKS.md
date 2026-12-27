# Phase 4 & Backlog Tasks

> **Historical planning doc.** GitHub Project #4 is closed; work lives in Jira project `KAN`. Better-Auth was retired 2026-12-01 (INF-1 etc. superseded).

---

## 🔴 Infra Prerequisites (Do First)

| # | Task | Description | Priority | Tags |
|---|------|-------------|----------|------|
| ~~INF-1~~ | Migrate other apps from Better-Auth | **Superseded 2026-12-01** — Better-Auth retired; all apps use local auth | — | `infra`, `auth` |
| INF-2 | Mail relay task | Set up/verify mail relay (Gmail SMTP on oradb) for transactional emails | Critical | `infra`, `email` |
| INF-3 | Residual service cleanup on oradev/oradb | Verify no residual `legacy-app`/`legacy-app` containers, services, schemas, cron jobs | High | `infra`, `cleanup` |
| INF-4 | UDhyam backlog audit | Review `docs/PHASE2.md` items tagged `legacy-app` — confirm all folded, no residual data | High | `infra`, `legacy-app` |

---

## 🟢 Phase 4 — New Functionality

| # | Task | Description | Priority | Tags |
|---|------|-------------|----------|------|
| FT-1 | **Notifications System** | In-app + email + push notifications for: approval requests, low stock, scheduled reports, settlement reminders, payment failures | High | `feature`, `notifications` |
| FT-2 | **Advanced Analytics / BI** | Cohort analysis, revenue forecasting, customer lifetime value, inventory turnover, GST liability trends, partner performance dashboards | High | `feature`, `analytics` |
| FT-3 | **Multi-Currency Support** | Base currency per workspace, FX rates (auto-fetch RBI/ECB), multi-currency invoicing, realized/unrealized gain/loss, currency-wise P&L | High | `feature`, `multi-currency` |
| FT-4 | **Document Management** | Attach files to transactions/parties, OCR for receipts, versioned documents, e-sign integration | Medium | `feature`, `documents` |
| FT-5 | **Mobile App (PWA Enhancement)** | Offline-first mutations, background sync, push notifications, native share targets, barcode scanning | Medium | `feature`, `mobile`, `pwa` |
| FT-6 | **API Webhooks v2** | Event filtering, retry policies per endpoint, dead-letter queue, webhook testing UI, HMAC rotation schedule | Medium | `feature`, `webhooks` |
| FT-7 | **Audit Log v2** | Structured events, searchable/filterable UI, export to SIEM, retention policies, compliance reports | Medium | `feature`, `audit` |
| FT-8 | **Team Collaboration** | Comments on transactions, @mentions, task assignment, approval threads, activity feed | Low | `feature`, `collaboration` |

---

## 🟡 Performance / Optimization

| # | Task | Description | Priority | Tags |
|---|------|-------------|----------|------|
| PERF-1 | **Bundle Size Audit** | Analyze Next.js bundle (`@next/bundle-analyzer`), remove unused deps, code-split heavy pages (reports, compliance), lazy-load charts | High | `perf`, `bundle` |
| PERF-2 | **Query Optimization** | Add missing indexes (composite on `workspace_id, created_at`), analyze slow queries via `pg_stat_statements`, use `EXPLAIN ANALYZE` on report queries | High | `perf`, `db` |
| PERF-2 | **Caching Strategy** | SWR/React Query for client, Redis/Cloudflare KV for API responses, CDN for static assets, stale-while-revalidate for reports | High | `perf`, `caching` |
| PERF-4 | **Image Optimization** | Next.js `<Image>` for all images, WebP/AVIF, responsive sizes, blur placeholders | Medium | `perf`, `images` |
| PERF-5 | **Font Optimization** | Subset fonts, `font-display: swap`, preload critical fonts, remove unused weights | Medium | `perf`, `fonts` |
| PERF-6 | **API Response Compression** | Brotli/Gzip for Hono responses, `Content-Encoding` headers | Low | `perf`, `api` |

---

## 🔵 Testing Expansion

| # | Task | Description | Priority | Tags |
|---|------|-------------|----------|------|
| TEST-1 | **Playwright E2E Suite** | Critical paths: auth (login/2FA/phone), billing flow, approval workflow, reports generation, settings | Critical | `test`, `e2e`, `playwright` |
| TEST-2 | **API Integration Tests** | Test all `/api/v1/*` endpoints with Supabase test DB, auth middleware, RBAC, rate limits | High | `test`, `integration`, `api` |
| TEST-3 | **Load Testing (k6)** | Simulate 500 concurrent users on billing, reports, webhooks; measure p95/p99 latency, error rates | High | `test`, `load`, `k6` |
| TEST-4 | **Visual Regression (Chromatic/Percy)** | Component library snapshots, page layouts across viewports | Medium | `test`, `visual` |
| TEST-5 | **Contract Testing (Pact)** | API consumer contracts for webhook consumers, mobile app | Medium | `test`, `contract` |
| TEST-6 | **Mutation Testing (Stryker)** | Verify unit test quality on critical paths (settlements, GST calc, TDS) | Low | `test`, `mutation` |

---

## 🟣 Deployment / Infrastructure

| # | Task | Description | Priority | Tags |
|---|------|-------------|----------|------|
| DEP-1 | **CI/CD Pipeline (GitHub Actions)** | Lint → TypeCheck → Test → Build → Deploy Preview → Deploy Prod; matrix for Node versions | Critical | `ci`, `deploy` |
| DEP-2 | **Staging Environment** | Separate Cloudflare Pages project, `chitragupta_dev` DB, local auth, seeded test data | High | `infra`, `staging` |
| DEP-3 | **Monitoring & Alerting** | Sentry (errors), Cloudflare Analytics (performance), Uptime (Better Uptime), custom metrics (billing volume, error rate) | High | `infra`, `monitoring` |
| DEP-4 | **Secrets Rotation Automation** | Rotate Supabase keys, JWT signing keys, webhook secrets, mail relay token on schedule | High | `infra`, `security` |
| DEP-5 | **Database Migration Pipeline** | Automated migration apply on deploy, rollback capability, drift detection | Medium | `infra`, `db` |
| DEP-6 | **Disaster Recovery Drill** | Quarterly restore test from backup, RTO/RPO validation, runbook update | Medium | `infra`, `dr` |

---

## 🟠 Code Quality / Technical Debt

| # | Task | Description | Priority | Tags |
|---|------|-------------|----------|------|
| CQ-1 | **Type Coverage** | `tsc --noEmit` strict, enable `noUncheckedIndexedAccess`, remove `any` (target < 5%), add `ts-prune` | High | `quality`, `typescript` |
| CQ-2 | **Component Refactoring** | Extract reusable UI primitives (DataTable, FormField, Modal, Select), remove duplicate logic | High | `quality`, `components` |
| CQ-3 | **Dead Code Removal** | `ts-prune`, `knip` for unused exports, dead routes, unused CSS | Medium | `quality`, `cleanup` |
| CQ-4 | **API Standardization** | Consistent error codes, pagination shape, filter/sort syntax, versioning strategy (`/v2/`) | Medium | `quality`, `api` |
| CQ-5 | **Documentation Sync** | Auto-generate API docs from OpenAPI, component docs from Storybook, architecture decision records (ADRs) | Medium | `quality`, `docs` |
| CQ-6 | **Dependency Audit** | `npm audit fix`, update major versions, replace deprecated pkgs (`moment`→`date-fns`, `lodash`→native) | Medium | `quality`, `deps` |

---

## 📋 UDhyam Backlog Audit (from `docs/PHASE2.md`)

| # | Original Item | Current Status | Action |
|---|---------------|----------------|--------|
| UDH-1 | UDhyam 16 tables folded under `workspace_id` | ✅ Done (migration `20261129004_fold_legacy-app_legacy-app.sql`) | Verify no residual `legacy-app` schema tables |
| UDH-2 | `legacy-app.vayalabs.in` 301 → `chitragupta.vayalabs.in` | ⏳ Pending (DNS deleted, Cloudflare Pages removed) | Confirm DNS/Cloudflare cleanup |
| UDH-3 | UDhyam repo archived | ⏳ Pending | Archive repo, disable Pages auto-deploys |
| UDH-4 | `scripts/reset-tenants.sql` handles `legacy-app` | ✅ Done | Verify script truncates `legacy-app.*` tables |
| UDH-5 | UDhyam data migrated to `chitragupta` schema | ✅ Done (migration `20261129004_fold_legacy-app_legacy-app.sql`) | Spot-check migrated data integrity |

---

## 📦 Labels for GitHub Project

```yaml
# Priority
- priority:critical
- priority:high
- priority:medium
- priority:low

# Category
- type:feature
- type:infra
- type:perf
- type:test
- type:ci
- type:security
- type:quality
- type:cleanup

# Component
- component:api
- component:frontend
- component:db
- component:auth
- component:infra
- component:docs

# Tag
- legacy-app
- legacy-app
- phase4
- backlog
```

---

## 📅 Suggested Sprint Order

1. **Sprint 1 (Infra)**: INF-1, INF-2, INF-3, INF-4
2. **Sprint 2 (Core Features)**: FT-1 (Notifications), FT-3 (Multi-Currency), PERF-1, PERF-2
3. **Sprint 3 (Testing + CI/CD)**: TEST-1, TEST-2, DEP-1, DEP-2
4. **Sprint 4 (Analytics + Caching)**: FT-2 (Analytics), PERF-3 (Caching), CQ-1 (Type Coverage)
5. **Sprint 5 (Advanced)**: FT-2 (BI), FT-4 (Documents), DEP-3 (Monitoring), CQ-2 (Components)
6. **Sprint 6+**: Remaining Phase 4 items, DEP-4+, CQ-3+

---

## 📝 Notes

- **GitHub Project #4**: All tasks live here with correct repo tag (`chitragupta`)
- **Notion is decommissioned** — do not write there
- **After each change**: Update wiki docs and commit+push (session.md always)
- **opencode owns GitHub Projects + wiki**; headless Claude owns repo implement→commit→push
- **sudo needs TTY** — agents cannot sudo; hand user a paste-block instead