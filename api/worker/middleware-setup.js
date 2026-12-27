// Worker middleware setup — extracted from _worker.js
import { cors } from 'hono/cors';
import { getApiDb } from '../utils/supabase.js';
import { securityHeadersForPath } from '../utils/security-headers.js';
import { rateLimitMiddleware, orgRateLimitMiddleware } from '../middleware/rate-limit.js';

export function registerMiddleware(app) {
  app.use('*', async (c, next) => {
    const requestId = `req-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    c.set('requestId', requestId);
    await next();
    const path = new URL(c.req.url).pathname;
    for (const [key, value] of Object.entries(securityHeadersForPath(path))) {
      c.res.headers.set(key, value);
    }
  });

  app.use('*', cors({
    origin: (origin, c) => {
      // The Pages domain is gone (KAN-328): one Worker, one hostname. The
      // workers.dev address is the local stand-in for a curl against the API.
      const allowed = c.env.ALLOWED_ORIGINS?.split(',') || ['https://chitragupta.vayalabs.in', 'http://localhost:5173'];
      return allowed.includes(origin) ? origin : undefined;
    },
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
  }));

  // Liveness/readiness — registered BEFORE rate limiting so probes never 429.
  // KAN-25: previews of this same Worker point at the dev database. Expose only
  // the dev/live label (never the URL or any secret) so a reviewer can confirm
  // a preview is isolated without guessing from the alias.
  app.get('/api/health', (c) => c.json({
    ok: true,
    environment: c.env.ENVIRONMENT || 'unknown',
    database: String(c.env.SUPABASE_URL || '').includes('/dev') ? 'dev' : 'live',
  }));
  // ponytail: temporary /api/debug/* probes (env dump + hardcoded test
  // credentials) removed 2026-12-01 — never expose bindings or demo logins.
  app.get('/api/ready', async (c) => {
    try {
      const db = getApiDb(c.env);
      const { error } = await db.from('workspaces').select('id').limit(1);
      if (error) throw error;
      return c.json({ ok: true, db: true });
    } catch {
      return c.json({ ok: false, db: false }, 503);
    }
  });

  // Global rate limiting: 100 req/min for all API routes
  app.use('/api/*', rateLimitMiddleware(100, 60));

  // Stricter rate limit for auth endpoints
  app.use('/api/auth/*', rateLimitMiddleware(20, 60));

  // Per-org rate limit: 500 req/min for org-scoped routes
  app.use('/api/v1/organizations/:org_id/*', orgRateLimitMiddleware(60));

  // Legacy static-html routes -> canonical Next.js pages
  app.get('/terms.html', (c) => c.redirect('/terms', 301));
  app.get('/privacy.html', (c) => c.redirect('/privacy', 301));
  app.get('/guide.html', (c) => c.redirect('/guide', 301));
  app.get('/security.html', (c) => c.redirect('/security', 301));
  app.get('/dpo.html', (c) => c.redirect('/dpo', 301));
  app.get('/privacy-settings.html', (c) => c.redirect('/settings', 301));
  app.get('/privacy-settings', (c) => c.redirect('/settings', 301));
}