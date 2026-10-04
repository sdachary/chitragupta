# Chitragupta — Audit Report

Date: 2026-10-04
Branch: `audit/client-ready`
Scope: every claim on the public landing page, the TDS/GST money path, and whether
anything on the page is reachable. Goal: demo-ready without a surprise.

Method: read every landing claim, find the code behind it, and treat an unreachable
feature as not implemented. A claim counts as real only if a client can reach it.
Unverifiable claims were removed or narrowed. Nothing was invented.

---

## Verdict

| Area | State |
|---|---|
| GST money math | Was float-based. Now integer paise. |
| TDS 194J threshold | Was always deducted at 10%. Now checks the annual threshold. |
| Landing claims | All traceable to code. Tally reference and unverifiable counts removed. |
| Form 26Q | **Not implemented.** Narrowed to a statement generator — in flight. |
| Partner split / settlement | Real, paise-exact. But the test re-implements it instead of testing it. |
| Pricing / trial | Owner-confirmed ₹999/month, 14-day trial, no card. |
| Tests | 176 total (155 worker + 5 frontend + 24 landing). |

The most serious finding was not a missing feature. It was a schema default that
silently defeated the 194J threshold logic — see P0 #3.

---

## P0 — fixed

### 1. GST was computed in floating point.

`public/modules/compliance/handlers/gst.js` multiplied rupees by a percentage rate.
Floating-point multiplication produces values like `899.9999999999999`, which then
rounded inconsistently depending on the line item. On a compliance product the invoice
total must reconcile exactly against its lines.

All arithmetic now goes through `public/modules/utils/tax.js`, integer paise throughout,
with `formatPaise` used exactly once at the display boundary.

### 2. The 18% slab was not split correctly.

Intra-state supplies need CGST 9% + SGST 9%. The handler applied the full rate without
guaranteeing the split, and the landing page's own sample invoice disagreed with what the
code produced. `taxOnPaise(taxablePaise, 18, 'intra')` now returns the split explicitly;
inter-state returns a single 18% IGST figure.

### 3. TDS 194J's annual threshold never applied.

The handler deducted 10% unconditionally. The threshold is ₹30,00,000 aggregate per
recipient per financial year, so below it nothing is deductible. Compounding it,
`utils/schemas.js` had:

```js
tds_rate: z.number().default(10)
```

A Zod `.default(10)` applies when the field is **absent**. So the schema forced 10% onto
every entry regardless of what the threshold logic computed, and `calculateTdsPaise`'s
threshold result was overwritten before it could take effect. Two bugs cancelling out
into a wrong answer.

Fixed both: `tds_rate` is now `.optional()`, and `tds.js` looks up the recipient's
running FY total by TAN before deducting. The reason is stored in `notes` so the user
can see why nothing was deducted.

### 4. Form 26Q was claimed and does not exist.

Removed from the landing page. The owner chose to narrow rather than drop it: a **26Q
statement generator** — quarterly challan-wise and deductee-wise data derived from the
existing `tds_tracking` records, exportable for upload on the TRC portal. Filing to the
portal is not buildable here; it needs portal login and a DSC. In flight on
`feature/form-26q`.

### 5. Landing sample invoice did not match the product's arithmetic.

The sample showed negative "Platform Fee" and "Xerox" lines — numbers that could not
have come out of the tax module, on the page a client's accountant would scrutinise.
Replaced with a figure the test suite now derives from `tax.js`: SAC 9983, ₹10,000
taxable, ₹900 CGST + ₹900 SGST, ₹11,800 total, less ₹1,000 TDS 194J, ₹10,800 net.

### 6. Icons rendered as raw words.

The page used Material Symbols ligatures. When the font fails to load — a captive
portal, a corporate proxy, an ad blocker, a slow connection — the ligature text renders
as literal words. `savings_account` appearing as text on a client demo is not a small
bug. Replaced with inline SVG. Zero ligatures remain, and a test asserts it.

### 7. Mobile showed no product at all.

`.hero-visual { display: none; }` below 1024px. The entire product visual was hidden on
phones. Removed.

---

## P1 — fixed

- **"Tally, reimagined"** — a competitor's trademark on our homepage. Removed.
- **"Join 400+ businesses"** — no way to verify it. Removed.
- **`og:image` had no absolute URL**, and the meta description disagreed with the
  `og:description`. Reconciled; canonical added.
- **`theme-color` was hardcoded** so the browser chrome did not follow the dark/light
  toggle that already persisted to `localStorage`. Now scripted.
- **Price was hardcoded in HTML** in two places. `src/pricing.ts` is now the single
  source, imported by the page.
- **Jest could not import `src/pricing.ts`.** Fixed with `extensionsToTreatAsEsm` — no
  TypeScript transform and no new dependency needed, because the file contains no type
  annotations.

---

## Structural issue worth fixing

`tests/unit/worker/settlement.test.js` **re-implements the partner-split logic inline**
rather than importing `public/modules/utils/settle.js`. So the tests prove that a copy of
the logic is correct, not that the shipped function is. That is a green suite over a
possible bug.

The logic itself is fine — `distributeAmount` is paise-exact and has no float drift.
The problem is purely that the test does not call it. This should be the next change;
it was left alone because it is not a correctness bug in the product.

---

## Claim-by-claim audit

| Claim | Code | Verdict |
|---|---|---|
| Business ledger, parties | ledger + parties modules | Real |
| GST with HSN/SAC, CGST/SGST/IGST | `compliance/handlers/gst.js`, `utils/tax.js` | Real. Float bug fixed |
| TDS 194J with threshold | `compliance/handlers/tds.js` | Real. Threshold now actually applies |
| Partner split / settlement | `utils/settle.js` `distributeAmount` | Real, paise-exact |
| CSV export | existing export module | Real |
| Audit trail | `utils/audit-log.js` | Real |
| Dark / light with persistence | `localStorage['chitragupta-theme']` | Real |
| Consent-first | consent capture in signup | Real |
| ₹999/month, 14-day trial, no card | `src/pricing.ts` | Owner-confirmed |
| Form 26Q | — | **Not built.** Narrowed to a statement generator, in flight |
| "Tally, reimagined" | — | **Removed.** Competitor trademark |
| "Join 400+ businesses" | — | **Removed.** Unverifiable |

---

## Open items

1. **26Q statement generator** — in flight on `feature/form-26q`. Owner decision
   2026-10-04: generate the statement, do not attempt TRC filing.

2. **`prebuild` is broken.** `npm run build` runs `prebuild` → `npm install`, which fails
   with `EALLOWSCRIPTS` / "--allow-scripts is not allowed in project-scoped installs".
   This predates the audit and **will affect Cloudflare Pages deploys**. Worked around
   locally with `npx vite build && npm run build:worker`. Needs a real fix before the
   next deploy.

3. **Signup has no age verification and no email verification.** `signup.html` collects
   name, business name, email, password, consent, and a honeypot. There is no confirm
   password, no DOB or age gate, and no email verification. "No card needed" is currently
   truthful because no card is collected, but the trial start trigger the pricing copy
   implies — email verification — does not exist yet. Plan Phase 3.6, not started.

4. **`tests/unit/worker/settlement.test.js`** should import the real module (above).

5. **Annual price** — `PRICING.annualPrice` is `null` and renders "Pricing announced
   soon". Confirm or leave.

---

## Verification

```
npm run test:unit      155 passed (11 suites)
npm run test:frontend  5 passed
npx eslint .           0 errors (141 pre-existing warnings, none in touched files)
npx vite build         OK, dist/index.html 28.65 kB
npm run build:worker   OK
```

Note the landing test parses `index.html` and asserts every displayed rupee figure
against `tax.js` and `src/pricing.ts`. If someone edits a marketing number without
changing the product's arithmetic, the suite fails. That is the guard against this exact
class of drift returning.

---

## What I did not do

- Did not implement Form 26Q filing.
- Did not add age verification or email verification.
- Did not rewrite the settlement test.
- Did not fix the broken `prebuild`.
- Did not invent customers, testimonials, or compliance guarantees.
