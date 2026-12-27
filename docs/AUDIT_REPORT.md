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
portal is not buildable here; it needs portal login and a DSC. Merged; see "Form 26Q —
what it is and is not" below.

### 8. Free trials never expired.

`businesses` had no `trial_end` column at all, so a FREE organisation stayed free
forever. `subscriptionBlockReason()` now enforces 14 days **or** the 100-transaction
cap on the write path, and reads and exports stay open. The gate fails open on a DB
error — a database hiccup must not lock a paying merchant out of their books.
Migration `supabase/migrations/20261004001_trial_14_days.sql` adds the column and
backfills existing FREE orgs; **not yet applied**, runbook in `docs/APPLY_MIGRATIONS.md`.

The backfill is not optional in that migration. A NULL `trial_end` reads as "no expiry",
which is the bug being fixed — so skipping it would re-grant a permanent trial to every
organisation that exists today while shipping the gate meant to close it.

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

`tests/unit/worker/settlement.test.js` **re-implemented the partner-split logic inline**
rather than importing `public/modules/utils/settle.js`, so it proved a copy of the logic
correct rather than the shipped function — and would have stayed green through any
refactor of the real code. It now imports `distributeAmount`, which is the piece all
three settlement engines actually share, and the six-condition model is kept clearly
labelled as a specification rather than coverage. That is the honest split: there is no
single shipped function for the branch logic, because `_worker.js`,
`approvals/routes.js` and `business/handlers/reports.js` each write it inline and
deliberately diverge (see `TASKS.md`). Unifying them is a product decision, not a
refactor.

**Writing that import found a real bug in `distributeAmount`.** Its zero-weight guard
read `weightSum || mbrs.length` and left the individual weights at zero — so it divided
the total by the member count and then multiplied by zero for every member, landing the
entire amount on the last partner. Unreachable from the three current callers, since all
of them guard on `activeOwnershipTotal > 0` first, but a silent total-loss for one
partner is not something to leave in a money function waiting for the fourth caller. It
now falls back on the weights themselves.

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

## Form 26Q — what it is and is not

Merged on `audit/client-ready`. The name hides a trap: "26Q support" can mean four
different products, and this is one of them.

| | What it is | Who files | Built? |
|---|---|---|---|
| **Form 26Q** | Quarterly return for TDS **you deducted** | Deductor → TRC | Data prep: yes. Filing: no |
| **Form 16A** | Annual TDS certificate the **payee** uses | Deductor → payee | No — needs a year of payee data |
| **26AS** | Government's record of what was deducted *about you* | Nobody, you download it | Reconciliation view only |

What ships: a statement generator taking `tds_tracking` rows for a quarter, grouped by
section, producing Annexure A (payment-wise) and Annexure B (deductee-wise), exported as
JSON / CSV / print. Integer paise throughout.

**The gap that matters: Annexure A is not challan-wise, and cannot be with the current
schema.** There is no `challans` table anywhere in the database, so `paymentBankAccount`,
`challanDate` and `bsrCode` are always null. It groups on `certificate_no`, which is a
number the user typed, not a receipt they hold. A CA sees blank challan columns and it
cannot be uploaded to the TRC. Both this and the quarter-attribution caveat below are now
emitted as unconditional warnings **in the exported statement**, not just in source
comments — they are properties of the schema, so they are true on every run, and they
belong in the document the user hands to their CA.

Two more:

- Quarter attribution keys on `tds_tracking.created_at`, not the date of the underlying
  payment. Record a deduction in April for a March invoice and it lands in Q1, not Q4.
  This is the most likely source of a wrong quarter and there is no deduction-date column.
- The `tds_tracking` CHECK constraint permits only 194J, 194H, 194C, 194I, 194DA and
  other. **194G (commission), 194D (insurance) and 194 (dividends) cannot be recorded
  at all**, so they cannot appear on a return this generates.
- No filed 26Q has ever been checked against this output. The field sets are a proposal.

**Before any 26Q marketing claim: have a CA who files 26Q for real clients check a CSV
export against a return they have filed.** One conversation converts this from
"unverified" into either "ship it" or a list of what is wrong. No amount of further code
substitutes for that.

Making Annexure A real needs a `challans` table (BSR code, bank account, challan no,
date, amount) plus an entry UI — roughly a day, but only worth it after the CA confirms
the shape.

---

## Open items

1. **26Q needs a CA review** before it is claimed anywhere public. See above.

2. ~~**`prebuild` is broken.**~~ **Fixed.** `prebuild` ran `npm install` as a build
   step, which re-enters npm's install path and trips `EALLOWSCRIPTS` ("--allow-scripts
   is not allowed in project-scoped installs"). It was also redundant — the deploy
   platform installs dependencies itself, so running install as a hook before build
   accomplishes nothing except the failure. Removed from `package.json`.
   `npm run build` now completes, which is what Cloudflare Pages runs. Present since the
   initial commit, so this was going to fail on the next Pages deploy.

3. **Signup has no age verification and no email verification.** `signup.html` collects
   name, business name, email, password, consent, and a honeypot. There is no confirm
   password, no DOB or age gate, and no email verification. "No card needed" is currently
   truthful because no card is collected, but the trial start trigger the pricing copy
   implies — email verification — does not exist yet. Plan Phase 3.6, not started.

5. ~~**The trial migration is unapplied.**~~ It was worse than unapplied: it targeted
   `public.businesses`, and there is no `businesses` table in `public` at all. It lives
   as `chitragupta.businesses`, so the `ALTER` could never have run and the 14-day half
   of the trial promise has never existed. The worker hid it — both reads sit inside
   `try/catch` that fails open, so nothing errored visibly, the trial simply never
   ended. Fixed in `bcf6979`. Still needs applying, along with the single paid tier;
   same paste-block as Legacy-app's.

6. **The decided price was never implemented.** `src/pricing.ts` has carried ₹999 and
   ₹9,990 since 2026-10-04 and **nothing imports it**. Both customer-visible surfaces
   read `subscription_pricing`, seeded at ₹499 for the entry plan, plus a hardcoded
   plan-card array in the subscription handler with the same two numbers. So the product
   charged ₹499 and the guide quoted ₹499, against a decision on file saying ₹999.
   Fixed in `2857e1b` — one paid tier, DB and code and guide all agreeing.

7. **Paid activation has not been walked end to end.** Nobody has run signup → first
   transaction → payment → access. If `subscription_tier` fails to flip after the owner
   verifies a manual payment, the client stays locked out on a paid plan. This is the
   highest-risk untested path in the product, and it got riskier when the tier model
   changed underneath it.

---

## Verification

```
npm run test:unit      194 passed (14 suites)
npm run test:frontend  5 passed
npx eslint .           0 errors (145 pre-existing warnings, none in touched files)
npm run build          OK (vite + worker)
```

Database work verified against a restored copy of production in a
`postgres:16-alpine` container:

```
001 → 002, three consecutive passes, clean
stale tier refs=0  paid monthly=999.00  free max_transactions=100
FREE orgs with a NULL trial_end: 0 of 5
STARTER moved to PAID rather than left behind
```

Note the landing test parses `index.html` and asserts every displayed rupee figure
against `tax.js` and `src/pricing.ts`. If someone edits a marketing number without
changing the product's arithmetic, the suite fails. That is the guard against this exact
class of drift returning.

---

## What I did not do

- Did not implement Form 26Q filing, Form 16A, or 26AS reconciliation.
- Did not add a `challans` table, so Annexure A stays structurally incomplete.
- Did not widen the `tds_tracking` section CHECK constraint to 194D / 194G / 194.
- Did not add age verification or email verification.
- Did not apply any migration to any database.
- Did not invent customers, testimonials, or compliance guarantees.
