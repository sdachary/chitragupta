// CSP: no 'unsafe-inline'. Next static export emits inline style attrs and
// per-build bootstrap scripts, so we pin their sha256 hashes (generated from
// out/*.html by scripts/csp-hashes.cjs, run in `npm run build`).
import { INLINE_STYLE_HASHES, INLINE_SCRIPT_HASHES } from './csp-hashes.generated.js';

const styleHashes = INLINE_STYLE_HASHES.map((h) => `'sha256-${h}'`).join(' ');
const scriptHashes = INLINE_SCRIPT_HASHES.map((h) => `'sha256-${h}'`).join(' ');

const BASE_CSP = [
  "default-src 'self'",
  `script-src 'self' ${scriptHashes}`,
  "style-src 'self' https://fonts.googleapis.com",
  `style-src-attr 'unsafe-hashes' ${styleHashes}`,
  "img-src 'self' data: https:",
  "font-src 'self' https://fonts.gstatic.com data:",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  'upgrade-insecure-requests',
].join('; ');

// /docs and /scalar are self-hosted under /vendor (no CDN/inline), so they use
// the same strict CSP as the app.
const baseSecurityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Permitted-Cross-Domain-Policies': 'none',
};

export const securityHeaders = { ...baseSecurityHeaders, 'Content-Security-Policy': BASE_CSP };

export function securityHeadersForPath(_pathname = '/') {
  return { ...baseSecurityHeaders, 'Content-Security-Policy': BASE_CSP };
}
