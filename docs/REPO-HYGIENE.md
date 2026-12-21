# Repo Hygiene — chitragupta

One gate to run before any commit that changes code:

```bash
npm run check   # eslint → jest (215 worker) → vitest (5 frontend) → vite+esbuild build
```

## The gates

| Gate | Command | Notes |
|---|---|---|
| Lint | `npm run lint` | must be **0 errors** (warnings reviewed) |
| Dead code | `npm run knip` | `knip.json` treats `components/ui/**` re-exports and the `api/utils/schemas.js` public re-export as deliberate surface (see below); everything else must be clean |
| Unit (worker) | `npm run test:unit` | jest, `tests/unit/worker` |
| Unit (frontend) | `npm run test:frontend` | vitest, `tests/unit/frontend` |
| Contrast (a11y) | `node scripts/contrast-audit.cjs --fail-on-aa --project=chitragupta` | runs in CI; 0 AA violations. It also measures the **tinted boxes** (`bg-primary/10` with `text-primary`, `bg-destructive/10` with `text-destructive` — the badges and the error boxes): a pair with `alpha` is that colour at that opacity over the surface, which is what the browser paints. |
| Grants + identity | `node scripts/grants-audit.js` and `tests/unit/worker/kan164-no-anon-fallback.test.js` | the browser roles hold nothing but three reference tables, and the API has **one** database identity: the anon client is deleted, so a missing service key is a configuration error, not a silent downgrade |
| Build | `npm run build` | vite + worker bundle into `dist/` |
| Customer erasure | `tests/unit/worker/customer-erasure.test.js` | every table that holds a customer's personal data has to be in the sweep, and the contact fields have to become NULL — a table that quietly drops out of the sweep is the failure nobody notices |
| GST credentials | `tests/unit/worker/gst-credentials.test.js` | the portal credential is per shop and per GSTIN, encrypted at rest, never sent back, and the **signing certificate is never stored** — the schema has no column for it, so the owner's decision cannot be quietly reversed by a later migration |
| Customer id | `tests/unit/worker/customer-id.test.js` | the ledger carries the customer's id, not only their name — a bill that names a customer must say *which* one, or the erasure sweep takes the wrong Ramesh's invoice with it |
| aislop score | `~/.npm/_npx/91a2954dc9ff87cc/node_modules/.bin/aislop . --format json` | score trend, JSON diagnostics keyed by rule |
| Audit | `npm audit --omit=dev --audit-level=critical` | monthly is fine; per CI shared workflow |

## Documented false positives — do NOT re-chase

Verified on 2026-11-10; revisit only if the code changes:

- `public/modules/api-docs.js` duplicate-block warnings — generator-style file, blocks are per-endpoint by design.
- `hardcoded-url` warnings (worker, auth, email, middleware, api-docs) — bound API endpoints/default origins.
- knip "unused dependency": `chart.js` (used in `src/charts/index.ts`), `jspdf` / `jspdf-autotable` (used in `src/features/transactions/generation.ts`) — knip misses the import paths used.
- knip unused exports in `src/pricing.ts` / `TDS_RATES` — kept intentionally as public surface; not deletable without an owner call. `knip.json` waives `exports` for `api/utils/schemas.js` (the `TDS_RATES` re-export) and for `components/ui/**` (shadcn-style primitives kept as a component library).
- `chart.js` is also loaded from a CDN in `dashboard.html`; `jspdf` / `jspdf-autotable` are kept for the PDF export path. All three are in `ignoreDependencies`.

**Never run `aislop fix`** — the auto-fixer corrupts valid code.

## Resolved audit trail (for conditioning agents)

- 2026-09-24 audit (TASKS.md): all items resolved — shared settle engine, side-effect call order, dead middleware, report-handler consolidation.
- 2026-11-10 sweep: landing-page glass-bar class swap fix (`41026b2`), CSP beacon allowance, duplicate `theme.js` script removed, duplicate `chartCard` skeleton removed, `ErrorState.showFieldError` switched to safe DOM text nodes (was the only unescaped innerHTML in `src/`), `scripts/contrast-audit.cjs` unused var removed, `.cjs` require() un-blocked in eslint config. Known-safe innerHTML sites (skeleton templates, `src/features/admin.ts` — everything pre-escaped) reviewed and accepted.
- 2026-11-10 complexity phases (each gated on `npm run check`, aislop code-quality 53→50, score 71→75):
  - Phase 1 `029dbe4` — deduped `createCustomReportHandler`: both routers registered the same path; kept the zod-validated compliance copy, deleted the unreachable/drifting business copy (net −62 lines).
  - Phase 2 `4cd7fcf` — extracted `computeLegacySettlements` pure engine (`utils/legacy-settlements.js`); handler is a thin HTTP wrapper; 6 paise-exact unit tests freezing legacy semantics (incl. settlement-txn `partner_id` credit behaviour).
  - Phase 3 `a62d990` — split `buildForm26Q` into accumulate/emit stages; extracted `matchP2PSettlements` from the settlement engine (both pure, paise-exact tests cover them).
  - Phase 4 `e2fb985` — `scripts/contrast-audit.cjs` `main()` split into `auditProject` + `printSummary`.
  - Phase 5a `e16de42` — extracted `computeBusinessSettlements` from `business/handlers/reports.js` (192→~120 lines); 6 paise-exact tests documenting the divergent branch logic (e.g. non-silent revenue partner alone = no-op).
  - Phase 5b `94cfb21` — `approvals/routes.js` (416 lines) → 4 handler modules + `computeApprovalsSettlement` (3rd settlement variant, sort-by-balance matcher frozen, paise-exact tests).
  - Phase 5c `b4f3042` — `dpdp/routes.js` (357 lines) → 5 handler modules (consent, data-access, deletion, grievance, correction).
  - Phase 5d `29e8562` — `auth/handlers/auth.js` (350 lines) → 6 handler modules + `better-auth.js` & `user-lookup.js` shared libs.
  - Phase 6a `574fb88` — `src/features/partners/settlements.ts` `renderSettlementBalances` (160 lines) → `src/builders/settlement-balances.ts` + 5 vitest/JSDOM tests.
  - Phase 6b `574fb88` — `src/features/transactions/list.ts` `renderTransactionList` (120 lines) → `src/builders/transaction-list.ts` + 6 tests.
  - Phase 6c `574fb88` — `src/features/transactions/list.ts` `openEditTransactionModal` (100 lines) → `src/builders/edit-transaction-form.ts` + 6 tests.
  - Phase 6d `574fb88` — `src/features/settings.ts` `initSubscriptionListeners` nested `renderPlanCards` (50 lines) → `src/builders/plan-cards.ts` + 6 tests.
  - NOTE: run tests via `npm run test:unit` / `npm run check`, not bare `npx jest` — the suites require `NODE_OPTIONS=--experimental-vm-modules`.

## Remaining complexity debt (next phases, in order)

1. Worker entry-point handlers: `auth/handlers/signup.js` (signup is one atomic operation), `approvals/handlers/settlement-run.js` (the money math engine is long by design — see settle.js), `utils/legacy-settlements.js` (engine frozen, tests pass) — these are acceptable as-is.
2. Barrel waivers: `public/_worker.js`, `public/modules/api-docs.js`, `scripts/contrast-audit.cjs` — file-too-large is a barrel/generator pattern, documented FP.
3. Frontend long functions: `src/app.ts` L145 `init()` (344 lines), `src/features/compliance.ts` L234 `initComplianceListeners`, `src/features/partners/partners.ts` L106 `initPartnerListeners`, `src/features/settings.ts` L204 `initSettingsListeners`, `src/charts/index.ts` L228 `createCashFlowProjectionChart` — these are listener initializers or chart configs, acceptable as-is unless they grow further.

**Never run `aislop fix`** — the auto-fixer corrupts valid code.

## If you touch auth / data / deploy

Check `wiki/SECRETS.md` + the CSP in `public/modules/utils/security-headers.js`;
verify rendered output of any page that interpolates data (escape or DOM text nodes).
