# Security Policy — Chitragupta

## Supported Versions
Only the latest deployed version of Chitragupta receives security updates.

## Reporting a Vulnerability
We take security seriously. If you discover a security vulnerability, please report it privately:

**Email:** hello@vayalabs.in

**Do not** file a public GitHub issue or discuss the vulnerability in public forums.

### What to include:
- Description of the vulnerability
- Steps to reproduce
- Affected versions
- Any potential impact

### Response timeline:
- **24 hours:** Acknowledgment of receipt
- **7 days:** Initial assessment and remediation plan
- **30 days:** Fix deployed (or rationale for extended timeline)

## Security Practices

### Authentication & Authorization
- **Local auth** (`api/utils/auth-local.js`) — opaque session tokens stored hashed in `chitragupta.sessions`, validated by Hono middleware; sign-out revokes the row; no shared Better-Auth origin since 2026-12-01
- **TOTP 2FA** — RFC 6238 compliant, SHA-1, 30s window, 6 digits (Settings → 2FA)
- **Phone OTP** — 6-digit SMS codes, 10-min expiry, 3-attempt limit, rate-limited (Settings → Phone)
- **Row-Level Security (RLS)** — Every table org-scoped, enforced at Postgres level

### Transport & Storage
- **TLS 1.3** everywhere (Cloudflare edge + Supabase)
- **AES-256** at rest (hosted database encryption)
- **CSP headers** enforced — no inline scripts, strict sources
- **No hardcoded secrets** in client-side code; all via Wrangler secrets

### API Security
- **Rate limiting** — Auth endpoints, API endpoints, per-tier limits
- **Webhook signatures** — HMAC-SHA256 (Web Crypto API), timestamp, delivery ID, replay protection
- **Webhook retry** — Exponential backoff (1m, 2m, 4m, 8m, 16m), max 5 attempts, manual retry
- **CORS** — Strict origin allowlist, credentials included

### Data Protection (DPDP Act Compliance)
- **Consent at signup** — Granular, withdrawable anytime (Settings → Privacy)
- **Data portability** — One-click full export (JSON/Excel) of all tables
- **Right to erasure** — Account deletion purges personal data, retains audit/log for compliance
- **Data minimization** — Only collect what's needed for billing/compliance
- **Retention** — Your data, your rules; we don't auto-delete on cancellation

### Operations
- **Dependency updates** — Weekly automated PRs, security audit in CI
- **Secrets management** — Wrangler `pages secret put` (prod + preview), never in repo
- **Audit logging** — Every write action logged (user, action, entity, before/after)
- **Incident response** — Documented runbook, 24h acknowledgment, 7d assessment

## Verifying Webhook Signatures
```javascript
// Example: Verify HMAC-SHA256 signature
const crypto = require('crypto');
function verify(payload, secret, signature) {
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}
```
Headers sent: `X-Chitragupta-Signature`, `X-Chitragupta-Timestamp`, `X-Chitragupta-Delivery`, `X-Chitragupta-Event`

## Bug Bounty
We do not currently offer a bug bounty program. Responsible disclosure via hello@vayalabs.in is appreciated.
