# Repo Hygiene — chitragupta

One gate to run before any commit that changes code:

```bash
npm run check   # eslint → jest (215 worker) → vitest (5 frontend) → vite+esbuild build
```

## The gates

| Gate | Command | Notes |
|---|---|---|
| Lint | `npm run lint` | must be **0 errors** (warnings reviewed) |
| Unit (worker) | `npm run test:unit` | jest, `tests/unit/worker` |
| Unit (frontend) | `npm run test:frontend` | vitest, `tests/unit/frontend` |
| Contrast (a11y) | `node scripts/contrast-audit.cjs --fail-on-aa --project=chitragupta` | runs in CI; 0 AA violations |
| Build | `npm run build` | vite + worker bundle into `dist/` |
| aislop score | `~/.npm/_npx/91a2954dc9ff87cc/node_modules/.bin/aislop . --format json` | score trend, JSON diagnostics keyed by rule |
| Audit | `npm audit --omit=dev --audit-level=critical` | monthly is fine; per CI shared workflow |

## Documented false positives — do NOT re-chase

Verified on 2026-11-10; revisit only if the code changes:

- `public/modules/api-docs.js` duplicate-block warnings — generator-style file, blocks are per-endpoint by design.
- `hardcoded-url` warnings (worker, auth, email, middleware, api-docs) — bound API endpoints/default origins.
- knip "unused dependency": `chart.js` (used in `src/charts/index.ts`), `jspdf` / `jspdf-autotable` (used in `src/features/transactions/generation.ts`) — knip misses the import paths used.
- knip unused exports in `src/pricing.ts` / `TDS_RATES` — kept intentionally as public surface; not deletable without an owner call.

**Never run `aislop fix`** — the auto-fixer corrupts valid code.

## Resolved audit trail (for conditioning agents)

- 2026-09-24 audit (TASKS.md): all items resolved — shared settle engine, side-effect call order, dead middleware, report-handler consolidation.
- 2026-11-10 sweep: landing-page glass-bar class swap fix (`41026b2`), CSP beacon allowance, duplicate `theme.js` script removed, duplicate `chartCard` skeleton removed, `ErrorState.showFieldError` switched to safe DOM text nodes (was the only unescaped innerHTML in `src/`), `scripts/contrast-audit.cjs` unused var removed, `.cjs` require() un-blocked in eslint config. Known-safe innerHTML sites (skeleton templates, `src/features/admin.ts` — everything pre-escaped) reviewed and accepted.

## If you touch auth / data / deploy

Check `wiki/SECRETS.md` + the CSP in `public/modules/utils/security-headers.js`;
verify rendered output of any page that interpolates data (escape or DOM text nodes).
