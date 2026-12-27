// Security headers/CSP contract (KAN-328 hardening): no unsafe-inline styles/scripts
// on the app (hashed), HSTS, /docs gets a relaxed CSP for CDN-loaded UI.
import { describe, it, expect } from '@jest/globals';
import { securityHeaders, securityHeadersForPath } from '../../../api/utils/security-headers.js';
import { INLINE_STYLE_HASHES, INLINE_SCRIPT_HASHES } from '../../../api/utils/csp-hashes.generated.js';

describe('security headers', () => {
  it('ships the baseline hardening headers', () => {
    expect(securityHeaders['Strict-Transport-Security']).toMatch(/max-age=31536000/);
    expect(securityHeaders['X-Frame-Options']).toBe('DENY');
    expect(securityHeaders['X-Content-Type-Options']).toBe('nosniff');
    expect(securityHeaders['Cross-Origin-Opener-Policy']).toBe('same-origin');
    expect(securityHeaders['Cross-Origin-Resource-Policy']).toBe('same-origin');
    expect(securityHeaders['Content-Security-Policy']).toMatch(/frame-ancestors 'none'/);
    expect(securityHeaders['Content-Security-Policy']).toMatch(/object-src 'none'/);
  });

  it('does not allow unsafe-inline on the app', () => {
    const csp = securityHeaders['Content-Security-Policy'];
    expect(csp).not.toMatch(/style-src[^;]*'unsafe-inline'/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).toMatch(/style-src-attr 'unsafe-hashes'/);
    for (const h of INLINE_STYLE_HASHES) expect(csp).toContain(`'sha256-${h}'`);
    for (const h of INLINE_SCRIPT_HASHES) expect(csp).toContain(`'sha256-${h}'`);
  });

  it('uses the same strict CSP for docs (self-hosted, no inline/CDN)', () => {
    const docs = securityHeadersForPath('/docs')['Content-Security-Policy'];
    const app = securityHeadersForPath('/dashboard')['Content-Security-Policy'];
    expect(docs).toBe(app);
    expect(docs).not.toMatch(/'unsafe-inline'/);
  });
});
