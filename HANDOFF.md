# Chitragupta TypeScript → Go API migration — HANDOFF

Resume point for a fresh session. Read this first.

## Goal
Replace the TypeScript/Hono API under `api/` with idiomatic Go, file-for-file,
in the same repo (no separate project). The frontend (Next.js `app/`, `lib/`)
and the jest tests stay as-is for now; only the **API** is being ported.

## Repo / paths
- Live repo (git): `/home/deepak/Work/chitragupta/`
- Go module root: `/home/deepak/Work/chitragupta/go.mod` → `module chitragupta`, `go 1.24`
- Cross-package import paths: `chitragupta/api/<pkg>`, e.g.
  `chitragupta/api/utils`, `chitragupta/api/approvals/handlers`, `chitragupta/api/worker`,
  `chitragupta/api/compliance`, `chitragupta/api/compliance/gst-providers`,
  `chitragupta/api/compliance/portalerror`, `chitragupta/api/compliance/handlers`.

### Path typo incident (RESOLVED — do not repeat)
Earlier writes accidentally landed in a stray non-git tree
`/home/deepak/Work/chitragraphuta/` (extra "h"). It has been merged into the real
repo and deleted. **After every `write`, verify with `ls`/`find` that the file is
under `/home/deepak/Work/chitragupta/`, not `chitragraphuta`.**

### Stale duplicate tree
`/home/deepak/Work/chitragupta/api-go/` is an old full copy of the pre-migration
TS tree (all `.js`). It is NOT the live tree and is NOT being migrated. Leave it
alone (or delete only after confirming with the user it is a safe backup).

## Migration status
Migrated to Go (`.js` deleted, `.go` present) under `api/`:
- `api/utils/` — all 23 files (errors, schemas, auth-local, email, audit-log,
  supabase, crypto, budgets, business-settlements, settle, cache-service,
  customer, env-validate, ownership, seller, tax, security-headers, sentry,
  honeypot, csp-hashes.generated, form26q, legacy-settlements, subscription)
- `api/middleware/` — auth, organization, rate-limit, rate-limiter-do
- `api/users/handlers/` — users, phone-otp, integrations, audit-logs,
  reconciliation, two-factor, budgets; `api/users/routes.go`
- `api/approvals/handlers/` — approvals, webhooks, webhook-retries,
  deprecated-services, settlement-balance-calc, settlement-schedules,
  settlement-run, scheduled-reports, csv-imports; `api/approvals/routes.go`
- `api/business/handlers/` — organizations, transactions, parties, invoices,
  services, subscriptions, capabilities, dashboard, profile, reports, stock,
  admin-subscriptions; `api/business/` capabilities.go + routes.go
- `api/dpdp/` — consent, correction, data-access, deletion, grievance,
  customer-erasure, routes
- `api/expenses/` — handlers, category-examples, categorize, routes
- `api/api-docs/` — schemas (7) + index
- `api/auth/` — handlers (login, signup, password, verification, org-auth,
  user-lookup, signup-helpers, local-auth, refresh, session, auth) + cookies + routes
- `api/worker/` — scheduled-jobs, scheduled-deletions, scheduled-recurring,
  scheduled-reports, scheduled-settlements, scheduled-settlement-engine,
  middleware-setup
- `api/compliance/` — portalerror/portal-error.go, gst-portal.go,
  gst-credentials.go, gst-providers/nic.go,
  handlers/{gst-credentials, tds, custom-reports, form26q, recurring, invoices}

### REMAINING (6 files) — the resume target
1. `api/compliance/handlers/gst.js`      (264 lines) → `gst.go`
2. `api/compliance/handlers/legacy.js`   (372 lines) → `legacy.go`
3. `api/compliance/routes.js`            (113 lines) → `routes.go`
4. `api/partnership/handlers.js`                  → `handlers.go`
5. `api/partnership/handlers.test.js`             → `handlers_test.go`
6. `api/partnership/routes.js`                    → `routes.go`

Read each `.js`, write the `.go` in the same directory, then `rm` the `.js`.

## Conventions established (follow these)
- Package name = directory basename; dirs with hyphens use a joined name
  (`gst-providers` → `package gstproviders`; import path keeps the hyphen).
- Handlers are `func XxxHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID string, ...)`
  reading query/path via `r.URL.Query()` / `r.PathValue()`; they do NOT return errors
  — they write the response via `utils`.
- Money is integer paise end-to-end (`utils.ToPaise`, `utils.FromPaise`); rupees only
  at display/portal boundaries.
- Responses: `utils.SuccessResponse(w, data)` / `utils.SuccessResponse(w, data, 201)`,
  `utils.ErrorResponse(w, code, utils.ErrorDetails{...})`,
  `utils.ValidationErrorResponse(w, issues)`.
- Audit: `audit(db, orgID, userID, action, entityType, entityID, newValues)`
  (defined once in `api/compliance/handlers/gst-credentials.go`).
- JSON body: `decodeJSON(r, &v)` (defined in `api/compliance/handlers/helpers.go`).
  Other packages that need it must define their own local copy (Go has no cross-file
  reuse across packages); do not re-declare within the same package.
- DB: `database/sql` with `github.com/lib/pq` (registered in `api/utils/supabase.go`).
  Use `$1,$2,...` placeholders. Build dynamic `IN`/`UPDATE` with a local `itoa(n)`
  helper (already defined in `api/compliance/handlers/custom-reports.go`; mirror it
  per package if needed).
- Tenant isolation: every query filters `workspace_id = $1` (orgID). Never omit.

## Key shared helpers already ported (reuse, don't reimplement)
- `utils`: `ErrorResponse/ValidationErrorResponse/SuccessResponse/APIError`,
  `Hash/EncryptSecret/DecryptSecret/ToPaise/FromPaise`,
  `CalculateTDSPaise/TDSRates/QuarterDates/FYLabel/PANFromGstin/StateCodeFromGstin/
  ResolveSupplyType/SplitInclusiveTax/TaxSplitOnKnownTax/TaxOnPaise/FormatPaise/RoundOffToRupee`,
  `BuildForm26Q/Form26QCsv/Form26QHtml` (+`TDSRow`,`Form26QDeductor`),
  `ResolveCustomerID/ResolveCustomerIDs`, `SendEmail/EmailRequest`,
  `SecurityHeadersForPath`, `CaptureException`, `IsHoneypotSubmission`,
  `CheckOrgLimit/SubscriptionBlockReason/StartOfIstDayIso`,
  `ComputeBusinessSettlements`, `ComputeLegacySettlements`, `DistributeAmount`,
  `UpdateDynamicOwnership`, cache helpers.
- `approvals/handlers`: `Member/Transaction/SettlementEntry`, `DistributeAmount`,
  `ComputeApprovalsBalances`, `MatchApprovalsP2PSettlements`.
- `worker`: `ComputeScheduledSettlement` (aliases approvals), `RunScheduledReports`,
  `GenerateComplianceReport`, `ProcessSettlementSchedules`, `ProcessRecurringTransactions`,
  `ProcessDeletionRequests`, `PurgeExpiredRetentions`, `GcExpiredSessions`,
  `WorkerMiddleware/HealthHandler/ReadyHandler/RegisterWorkerRoutes`.
- `compliance`: `Provider` iface, `RegisterProvider/ProviderFor/PortalConnected`,
  `RequestEInvoice/CancelEInvoice/RequestEWaybill`, `NormaliseGstin`,
  `GetPortalCredential/PortalCredential.ToProvider`.
- `compliance/gst-providers`: `PortalCredentials`, `NICProvider/NicProvider`,
  `RequestEInvoice/CancelEInvoice/RequestEWaybill`, `BuildIrnPayload`, `SignPayload`,
  `Authenticate/ResetAuthCache`, `NICProviderName`.
- `compliance/portalerror`: `PortalError`, `portalerror.New`.

## Known compile blockers (fix in a `go build ./...` pass AFTER porting the 6 files)
1. **Duplicate symbols in `api/utils`**: `tax.go` AND `seller.go` both define
   `StateCodeFromGstin`, `ResolveSupplyType`, `SplitInclusiveTax`, `TaxSplitOnKnownTax`.
   `tax.js` is the single source of truth (seller.js imported from it). **Delete the
   four duplicates from `seller.go`**, keep `SellerConfig/GetSellerConfig/
   ComputeSubscriptionInvoiceTotals`, and call the `tax.go` versions.
2. Never compiled yet: run `cd /home/deepak/Work/chitragupta && go build ./...` and
   `go vet ./...`; fix import cycles / unused imports / missing helpers. Expect a few.
3. `go.mod` has no `require` for `github.com/lib/pq` yet → run `go mod tidy`
   (needs network) or vendor it.
4. Tests under `tests/unit/worker/*.test.js` are jest for the OLD worker; they are
   out of scope. Do not port them unless asked.
5. `lib/*.ts`, `app/`, `.next/`, `out/`, `dist/`, `public/`, `scripts/`, `types/`,
   `next.config.ts`, `jest.config.js`, `playwright.config.ts` are frontend/build —
   out of scope for this migration.

## Import-cycle rules (verified, keep respecting)
- `portalerror` imports nothing internal.
- `gst-providers` imports `portalerror` only.
- `compliance` imports `gst-providers` + `portalerror` (NOT `compliance/handlers`).
- `compliance/handlers` imports `compliance`, `worker`, `utils`.
- `worker` imports `approvals/handlers` + `utils` (NOT `compliance`).
- Keep it that way; a cycle breaks the build.

## How to resume (exact steps)
1. `cd /home/deepak/Work/chitragupta`
2. Port the 6 remaining files (read `.js` → write `.go` same dir → `rm` the `.js`).
   For `partnership/handlers.test.js`, port to `handlers_test.go` using the stdlib
   `testing` package (table-driven), not jest.
3. Fix the `seller.go`/`tax.go` duplicates (blocker #1).
4. `go mod tidy && go build ./... && go vet ./...`; iterate until clean.
5. Commit. Reference Jira KAN-455 (and sub-issues) if tracking.

## Verification one-liners
- Remaining API source: `find api -name '*.js' -o -name '*.ts'` (should be empty
  once the 6 are done; ignore `api-go/`).
- Confirm no stray tree: `ls /home/deepak/Work | grep chitragraphuta` (must be empty).