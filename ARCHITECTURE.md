# Architecture — Chitragupta

## Key Decisions
- Hono + TypeScript for lightweight edge-native API
- Partnership business ledger (transactions, settlements, GST/TDS) with DPDP-compliant consent management
- Supabase RLS for per-user data isolation
- Better-Auth (cookies) for session management via shared auth origin

## Data Flow
User → Hono routes → Supabase (RLS-scoped) → Response
Consent check before any processing feature

## Integration Points
- Supabase (auth, database, RLS, consent records)
- Cloudflare Pages (deploy, edge runtime)
