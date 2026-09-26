# Chitragupta refactor tasks (audit 2026-09-24)

## P1 — Shared settlement engine (`public/modules/utils/settle.js`)
**Files:** `public/_worker.js:235-349`, `public/modules/approvals/routes.js:97-212`, `public/modules/business/handlers/reports.js:23-108`
**Action:** Extract one `distributeAmount` + `computeBalances` + `netEntries`; replace all three copies.
**Verify:** `npm run test:unit` + eslint on touched files.

## P1 — Fix swallowed budget/ownership side effects
**Files:** `public/modules/business/handlers/transactions.js:88,91`
**Action:** Calls pass `(c.env, orgId, parsed)` but callees take `(orgId, txnType, amount, partnerId, db)` and `(orgId, db)` — fix args per `legacy.js:109,141` pattern (currently throw inside `.catch(()=>{})`, so budgets/ownership never update on v1 path).
**Verify:** `npm run test:unit` + manual POST creates budget alert.

## P1 — Delete dead middleware barrel + superseded copies
**Files:** `public/modules/middleware/index.js`, `middleware/cors.js`, `middleware/security.js`
**Action:** Delete (zero importers; index re-exports a non-existent symbol). Point future imports at `utils/security-headers.js`.
**Verify:** worker build + lint.

## P2 — Merge custom-report handlers
**Files:** `public/modules/compliance/handlers/custom-reports.js:40-79`, `public/modules/business/handlers/reports.js:191-251`
**Action:** Keep the `business` copy (has joins), re-export/delete the other.
**Verify:** `npm run test:unit` + lint.

## P2 — Route legacy services to canonical handlers
**Files:** `public/modules/compliance/handlers/legacy.js:446-486`, `public/modules/approvals/routes.js:402-427`
**Action:** Deprecated `/api/businesses/:businessId/services*` bodies call `business/handlers/services.js`; keep `Deprecation` headers.
**Verify:** `npm run test:unit` + lint.

## P2 — Shared auth-page head + theme script
**Files:** `login.html`, `signup.html`, `invite-partner.html`, `reset-password.html` (head ~1-20 + theme block ~19 lines each)
**Action:** Extract `public/partials/auth-head.html` + `public/auth-theme.js`.
**Verify:** build + open each page, toggle theme.

## P3 — Session/RBAC constants + DB helper
**Files:** `src/api.ts:13,37`, `src/auth.ts:96,204-208`, `public/modules/middleware/auth.js:81-89`, `getSupabaseAdmin(c.env) || getSupabase(c.env)` ×100+
**Action:** Shared `SESSION_KEYS`/`clearSession` + one RBAC map (backend authoritative); `getDb(c)` helper rolled out to `legacy.js`, `budgets.js`, `recurring.js` first.
**Verify:** `npm run test:frontend` + `npx tsc --noEmit` + `npm run test:unit`.
