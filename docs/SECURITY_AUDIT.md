# Security Audit — Chitragupta

**Date:** 2026-05-17
**Scope:** Cloudflare Worker API + Frontend SPA

---

## 1. Authentication (JWT)

### ✅ Implemented
- EdDSA (Ed25519) JWT with 90-day automatic key rotation via cron
- HMAC SHA-256 fallback for backward compatibility
- JWKS endpoint at `/.well-known/jwks.json`
- RBAC with 7 permission flags across OWNER/ADMIN/MEMBER roles
- TOTP 2FA support
- Organization-level multi-tenant isolation via `business_members` join

### ⚠️ Recommendations
- **Token refresh sliding window**: The refresh token has no explicit expiry. Add a max lifetime (e.g., 7 days) and enforce it on the refresh endpoint.
- **Revocation list**: Add a token blacklist (KV-based) for immediate logout across devices.
- **Rate-limit auth endpoints**: Already implemented (20 req/min for `/api/auth/*`). Consider adding account lockout after 5 failed attempts.

---

## 2. Input Validation

### ✅ Implemented
- Zod schemas for all API inputs (LoginSchema, SignupSchema, TransactionSchema, etc.)
- Type coercion prevented (Zod strict mode where applicable)
- SQL injection prevented by Supabase JS client (parameterized queries)

### ⚠️ Recommendations
- **Password complexity**: Enforced on signup/reset (min 8 chars, uppercase, lowercase, number, special char). Login allows existing weak passwords for backward compatibility.
- **Batch import limits**: CSV batch is limited to 100 transactions (enforced client + server).
- **Pagination limits**: Add a max page size cap (e.g., 100) to prevent resource exhaustion.

---

## 3. HTTP Security Headers

### ✅ Implemented
- `Content-Security-Policy`
- `Strict-Transport-Security`
- `X-Content-Type-Options`
- `X-Frame-Options`
- `X-XSS-Protection`
- `Referrer-Policy`

Verified in `public/modules/utils/security-headers.js` — all major headers present.

---

## 4. CORS

### ✅ Implemented
- Whitelist-based origin validation via `ALLOWED_ORIGINS` env var
- Fallback to localhost:5173 for development
- `maxAge: 86400` for preflight caching

### ⚠️ Recommendation
- Ensure `ALLOWED_ORIGINS` is set as a Cloudflare secret in production (not in `wrangler.toml`)

---

## 5. Rate Limiting

### ✅ Implemented
- Global: 100 req/min per IP
- Auth: 20 req/min per IP
- Org: 100/300/500 req/min based on subscription tier (FREE/STARTER/PRO)
- All implemented via Cloudflare KV with automatic windowing

### ⚠️ Recommendation
- Rate limiting is KV-backed which has eventual consistency. Consider Durable Objects for strict rate limiting at scale.

---

## 6. Data Security

### ✅ Implemented
- Soft-delete for transactions (data retention)
- Audit logging for all mutations
- Row-Level Security on Supabase tables
- Service role for privileged operations only

### ⚠️ Recommendations
- **Encryption at rest**: Supabase Pro includes it by default. Verify.
- **Environment secrets**: All keys stored as Cloudflare Secrets, not in code. Verified.
- **Field-level encryption**: Partner bank details would benefit from application-level encryption.

---

## 7. Frontend Security

### ✅ Implemented
- Token stored in `localStorage` (not cookies — acceptable for SPA)
- Automatic token refresh via refresh token
- Session timeout at 30 minutes of inactivity
- CSP headers prevent XSS

### ⚠️ Recommendations
- **Content Security Policy**: The CSP is set via worker headers but the frontend doesn't use nonce-based CSP. Consider adding nonces for inline scripts.
- **Sensitive data in localStorage**: Token + refresh token in localStorage is standard SPA practice but ensure no PII is stored there.

---

## 8. Compliance

### ✅ Implemented
- GST/TDS compliance reporting
- Audit trail for all financial mutations
- Data archival export

### ⚠️ Recommendation
- Add GDPR data export endpoint (user-level, not just org-level)

---

## Summary

| Category | Score | Status |
|----------|-------|--------|
| Authentication | 8/10 | ✅ Strong |
| Input Validation | 9/10 | ✅ Robust |
| HTTP Headers | 10/10 | ✅ Complete |
| CORS | 9/10 | ✅ Good |
| Rate Limiting | 8/10 | ✅ Tier-aware |
| Data Security | 7/10 | ⚠️ Minor gaps |
| Frontend | 8/10 | ✅ Solid |
| Compliance | 7/10 | ⚠️ Minor gaps |

**Overall: 8.3/10** — Production-ready with minor hardening.
