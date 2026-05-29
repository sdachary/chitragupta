# Chitragupta Roadmap

## Phase 1: Core Fixes (Done)
- Transaction save bug (description validation)
- Form field access (optional chaining)
- Withdrawal amount validation
- Session timeout scope
- Rate limiter KV error handling
- Login 500 (rate limiter try-catch)

## Phase 2: Partner & Settlement (Done)
- Report income/expense split (revenue_amount/cost_amount)
- Silent partner filter in settlements
- Quick Settle fix (activeMembers count)
- KV lazy-write pattern

## Phase 3: Infrastructure (Done)
- error_logs schema migration (public → chitragupta)
- Settlements handler try-catch
- Compliance routes null-guard

## Phase 4: Polish & Performance (Next)
- [ ] Code splitting for faster cold starts
- [ ] Offline fallback for KV operations
- [ ] Better error UX
- [ ] Transaction search/filter
