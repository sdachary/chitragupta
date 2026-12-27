# GitHub Issues — Ready to Copy/Paste

> **Historical template.** Project #4 is closed and Better-Auth was retired 2026-12-01. Work now lives in Jira `KAN`; do not copy these into GitHub. INF-1/DEP-2 below are superseded.

---

## INF-1: Migrate other apps from Better-Auth
**Priority**: Critical | **Labels**: `infra`, `auth`, `priority:critical`

### Description
Migrate any remaining apps to shared Better-Auth origin `api.vayalabs.in`.

### Acceptance Criteria
- [ ] All apps use shared Better-Auth origin
- [ ] Cookie-based auth works across apps
- [ ] No duplicate auth implementations
- [ ] Session sharing works correctly

---

## INF-2: Mail Relay Setup
**Priority**: Critical | **Labels**: `infra`, `email`, `priority:critical`

### Description
Set up/verify mail relay (Gmail SMTP on oradb) for transactional emails.

### Acceptance Criteria
- [ ] Mail relay configured on oradb
- [ ] Test email sent successfully
- [ ] Transactional emails work (OTP, approvals, reports)
- [ ] MAIL_RELAY_TOKEN secret configured

---

## INF-3: Residual Service Cleanup
**Priority**: High | **Labels**: `infra`, `cleanup`, `priority:high`

### Description
Verify no residual `legacy-app`/`legacy-app` containers, services, schemas, cron jobs on oradev/oradb.

### Acceptance Criteria
- [ ] No `legacy-app`/`legacy-app` Docker containers on oradev
- [ ] No `legacy-app`/`legacy-app` systemd services
- [ ] No `legacy-app`/`legacy-app` schemas on oradb (or empty)
- [ ] No cron jobs for old apps
- [ ] No nginx configs for old domains

---

## INF-4: UDhyam Backlog Audit
**Priority**: High | **Labels**: `infra`, `legacy-app`, `priority:high`

### Description
Review `docs/PHASE2.md` items tagged `legacy-app` — confirm all folded, no residual data.

### Acceptance Criteria
- [ ] All 16 UDhyam tables folded under `workspace_id` in `chitragupta` schema
- [ ] `legacy-app.vayalabs.in` DNS deleted, Cloudflare Pages removed
- [ ] UDhyam repo archived (not deleted)
- [ ] `scripts/reset-tenants.sql` handles `legacy-app.*` tables
- [ ] Data integrity verified for migrated data

---

## FT-1: Notifications System
**Priority**: High | **Labels**: `feature`, `notifications`, `priority:high`

### Description
In-app + email + push notifications for: approval requests, low stock, scheduled reports, settlement reminders, payment failures.

### Acceptance Criteria
- [ ] In-app notification center (bell icon)
- [ ] Email notifications (configurable per user)
- [ ] Push notifications (Web Push API)
- [ ] Notification preferences per user
- [ ] Real-time updates via WebSocket/SSE
- [ ] Mark as read, archive, delete

---

## FT-2: Advanced Analytics / BI
**Priority**: High | **Labels**: `feature`, `analytics`, `priority:high`

### Description
Cohort analysis, revenue forecasting, customer lifetime value, inventory turnover, GST liability trends, partner performance dashboards.

### Acceptance Criteria
- [ ] Revenue forecasting (ARIMA/Prophet)
- [ ] Customer lifetime value calculation
- [ ] Inventory turnover & days of inventory
- [ ] GST liability trends by month/quarter
- [ ] Partner performance scorecards
- [ ] Export to CSV/Excel/PDF

---

## FT-3: Multi-Currency Support
**Priority**: High | **Labels**: `feature`, `multi-currency`, `priority:high`

### Description
Base currency per workspace, FX rates (auto-fetch RBI/ECB), multi-currency invoicing, realized/unrealized gain/loss, currency-wise P&L.

### Acceptance Criteria
- [ ] Base currency per workspace (settings)
- [ ] Auto-fetch FX rates (RBI/ECB daily)
- [ ] Multi-currency line items on invoices
- [ ] Realized/unrealized FX gain/loss tracking
- [ ] Currency-wise P&L and balance sheet
- [ ] FX rate history & manual override

---

## PERF-1: Bundle Size Audit
**Priority**: High | **Labels**: `perf`, `bundle`, `priority:high`

### Description
Analyze Next.js bundle, remove unused deps, code-split heavy pages, lazy-load charts.

### Acceptance Criteria
- [ ] `@next/bundle-analyzer` integrated
- [ ] Unused dependencies removed
- [ ] Heavy pages code-split (reports, compliance)
- [ ] Charts lazy-loaded
- [ ] Initial JS < 200KB gzipped

---

## PERF-2: Query Optimization
**Priority**: High | **Labels**: `perf`, `db`, `priority:high`

### Description
Add missing indexes, analyze slow queries, use EXPLAIN ANALYZE on report queries.

### Acceptance Criteria
- [ ] Composite indexes on `(workspace_id, created_at)` for all tenant tables
- [ ] `pg_stat_statements` reviewed for top 20 slow queries
- [ ] `EXPLAIN ANALYZE` on all report queries
- [ ] p95 query latency < 100ms
- [ ] No sequential scans on tenant tables

---

## TEST-1: Playwright E2E Suite
**Priority**: Critical | **Labels**: `test`, `e2e`, `playwright`, `priority:critical`

### Description
Critical paths: auth (login/2FA/phone), billing flow, approval workflow, reports generation, settings.

### Acceptance Criteria
- [ ] Login flow (email/password + 2FA + phone OTP)
- [ ] Billing flow (create invoice → generate PDF → e-Invoice)
- [ ] Approval workflow (create → approve/reject)
- [ ] Reports generation (all types)
- [ ] Settings (2FA, phone, CSV import, backup)
- [ ] CI integration on PR

---

## DEP-1: CI/CD Pipeline
**Priority**: Critical | **Labels**: `ci`, `deploy`, `priority:critical`

### Description
GitHub Actions: Lint → TypeCheck → Test → Build → Deploy Preview → Deploy Prod.

### Acceptance Criteria
- [ ] Lint → TypeCheck → Unit Tests → Build
- [ ] Deploy Preview on PR
- [ ] Deploy Production on merge to main
- [ ] Matrix for Node 18/20/22
- [ ] Cache Next.js build, node_modules
- [ ] Slack/Discord notifications

---

## DEP-2: Staging Environment
**Priority**: High | **Labels**: `infra`, `staging`, `priority:high`

### Description
Separate Cloudflare Pages project, Supabase branch DB, separate Better-Auth origin, seeded test data.

### Acceptance Criteria
- [ ] Separate Cloudflare Pages project (`chitragupta-staging`)
- [ ] Supabase branch database (`chitragupta_staging`)
- [ ] Separate Better-Auth origin (`api-staging.vayalabs.in`)
- [ ] Seeded test data (2 workspaces, sample transactions)
- [ ] Deploy Preview → Staging → Production flow

---

## DEP-3: Monitoring & Alerting
**Priority**: High | **Labels**: `infra`, `monitoring`, `priority:high`

### Description
Sentry (errors), Cloudflare Analytics (performance), Uptime (Better Uptime), custom metrics.

### Acceptance Criteria
- [ ] Sentry integrated (frontend + backend)
- [ ] Cloudflare Analytics dashboard
- [ ] Uptime monitoring (Better Uptime / Pingdom)
- [ ] Custom metrics: billing volume, error rate, p95 latency
- [ ] Alert rules: error rate > 1%, p95 > 2s, downtime > 1min
- [ ] Slack/PagerDuty notifications

---

## CQ-1: Type Coverage
**Priority**: High | **Labels**: `quality`, `typescript`, `priority:high`

### Description
Strict TypeScript, enable `noUncheckedIndexedAccess`, remove `any` (target < 5%), add `ts-prune`.

### Acceptance Criteria
- [ ] `tsc --noEmit` passes strict
- [ ] `noUncheckedIndexedAccess` enabled
- [ ] `any` usage < 5% of codebase
- [ ] `ts-prune` / `knip` for unused exports
- [ ] All API handlers typed end-to-end

---

## CQ-2: Component Refactoring
**Priority**: High | **Labels**: `quality`, `components`, `priority:high`

### Description
Extract reusable UI primitives (DataTable, FormField, Modal, Select), remove duplicate logic.

### Acceptance Criteria
- [ ] DataTable component (sort, filter, pagination, export)
- [ ] FormField component (validation, error display)
- [ ] Modal/Dialog component (portal, focus trap, ESC)
- [ ] Select/Combobox component (search, multi-select)
- [ ] No duplicate logic across pages
- [ ] Storybook stories for all primitives

---

## UDH-1: UDhyam Residual Cleanup
**Priority**: High | **Labels**: `legacy-app`, `cleanup`, `priority:high`

### Description
Verify no residual `legacy-app` schema tables, confirm migration integrity.

### Acceptance Criteria
- [ ] No `legacy-app.*` tables on oradb (or all empty)
- [ ] Migration `20261129004_fold_legacy-app_legacy-app.sql` applied
- [ ] Data integrity spot-check (10% sample)
- [ ] `reset-tenants.sql` handles `legacy-app.*` tables
- [ ] UDhyam repo archived (not deleted)

---

## 📋 Quick Copy Commands

### Create All Issues at Once (gh CLI)
```bash
# Requires: gh auth login, gh extension install github/gh-projects
# Then create each issue with: gh issue create --title "..." --body "$(cat ...)" --label "..." --project "4"
```

### Bulk Label Creation
```bash
gh label create "priority:critical" --color "FF0000" --repo sdachary/chitragupta
gh label create "priority:high" --color "FF6600" --repo sdachary/chitragupta
gh label create "priority:medium" --color "FFA500" --repo sdachary/chitragupta
gh label create "priority:low" --color "00FF00" --repo sdachary/chitragupta
gh label create "infra" --color "0066CC" --repo sdachary/chitragupta
gh label create "feature" --color "00CC66" --repo sdachary/chitragupta
gh label create "perf" --color "CC00CC" --repo sdachary/chitragupta
gh label create "test" --color "CCCC00" --repo sdachary/chitragupta
gh label create "ci" --color "6600CC" --repo sdachary/chitragupta
gh label create "security" --color "FF0066" --repo sdachary/chitragupta
gh label create "quality" --color "66CCFF" --repo sdachary/chitragupta
gh label create "cleanup" --color "999999" --repo sdachary/chitragupta
gh label create "legacy-app" --color "CC6600" --repo sdachary/chitragupta
gh label create "legacy-app" --color "CC0066" --repo sdachary/chitragupta
gh label create "phase4" --color "00CCCC" --repo sdachary/chitragupta
gh label create "backlog" --color "CCCCCC" --repo sdachary/chitragupta
```

---

## 📋 Project Board Setup

### Columns (Kanban)
1. **Backlog** — All new issues
2. **Ready** — Prioritized, scoped, ready to start
3. **In Progress** — Actively being worked on
4. **In Review** — PR opened, awaiting review
5. **Done** — Merged to main, deployed

### Automation Rules
- Move to "In Progress" when PR opened
- Move to "In Review" when PR ready for review
- Move to "Done" when PR merged
- Auto-close stale issues after 30 days inactivity