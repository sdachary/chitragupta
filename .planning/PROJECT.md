# Chitragupta

## What This Is

Personal finance OS — tracks income, expenses, investments, and partner settlements. Built on Hono + Cloudflare Pages with Supabase backend. Local DB-backed sessions (opaque tokens stored hashed, revocable).

## Core Value

Accurate, real-time financial tracking with multi-partner settlement — the source of truth for who owes whom.

## Requirements

### Active

- [ ] Income/expense/investment CRUD with revenue_amount/cost_amount split
- [ ] Partner management with silent/non-silent classification
- [ ] Operational balance calculation (excluding silent partners)
- [ ] Quick Settle — one-click settlement between active partners
- [ ] Session timeout scoped (no localStorage.clear())
- [ ] Rate limiting with KV lazy-write pattern

### Out of Scope

- Tax filing — handled externally
- Bank integrations — manual entry only

## Constraints

- **Edge Runtime**: Cloudflare Pages — no Node.js APIs, no direct DB access
- **Supabase Schema**: `chitragupta` schema, not `public`
- **Auth**: Local DB-backed sessions — opaque tokens stored hashed, single-use rotating refresh tokens (no signing secret)
- **KV**: Free tier — 1000 PUT/day limit
- **State**: Remote (not local) — must work across sessions

## Key Decisions

- **D-01**: EdDSA over RSA — smaller keys, faster verify, native crypto.subtle *(superseded 2026-12-01: local DB-backed sessions replaced the EdDSA JWT design)*
- **D-02**: Silent partners excluded from operational balance — they invest but don't share expenses
- **D-03**: Revenue_amount/cost_amount for transactions (not just a single amount)
- **D-04**: KV lazy-write — only persist on first req, every 10th, or within 5 of limit
