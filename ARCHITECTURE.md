# Architecture — Chitragupta

## Key Decisions
- Hono + TypeScript for lightweight edge-native API
- Anonymous grievance submission with DPDP-compliant consent
- Supabase RLS for per-user data isolation
- httpOnly cookies for session management (DPDP Phase 28)

## Data Flow
User → Hono routes → Supabase (RLS-scoped) → Response
Consent check before any processing feature

## Integration Points
- Supabase (auth, database, RLS, consent records)
- Cloudflare Pages (deploy, edge runtime)
