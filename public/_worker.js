// Worker entry point — thin barrel registering middleware, routes, and handlers.
import { Hono } from 'hono';
import { validateEnv } from '../api/utils/env-validate.js';
import { captureException } from '../api/utils/sentry.js';
import { securityHeadersForPath } from '../api/utils/security-headers.js';
import { registerMiddleware } from '../api/worker/middleware-setup.js';
import { registerAuthRoutes } from '../api/auth/routes.js';
import { registerComplianceRoutes } from '../api/compliance/routes.js';
import { registerApprovalRoutes } from '../api/approvals/routes.js';
import { registerUserRoutes } from '../api/users/routes.js';
import { registerBusinessRoutes } from '../api/business/routes.js';
import { registerExpenseRoutes } from '../api/expenses/routes.js';
import { registerPartnershipRoutes } from '../api/partnership/routes.js';
import { registerDpdpRoutes } from '../api/dpdp/routes.js';
import { registerApiDocs } from '../api/api-docs/index.js';
import { handleScheduled } from '../api/worker/scheduled-jobs.js';
export { RateLimiterDO } from '../api/middleware/rate-limiter-do.js';

const app = new Hono();

app.onError((err, c) => {
  const requestId = c.get('requestId') || 'unknown';
  console.error(`[${requestId}]`, err);
  
  captureException(err, {
    env: c.env,
    url: c.req.url,
    method: c.req.method,
    orgId: c.get('orgId'),
    userId: c.get('userId'),
    extra: { requestId },
  });
  
  const isProd = c.env.ENVIRONMENT === 'production';
  const message = isProd ? 'Internal Server Error' : (err.message || 'Internal Server Error');
  
  return c.json({ 
    success: false,
    error: { code: 'INTERNAL_ERROR', message },
    timestamp: new Date().toISOString(),
  }, 500);
});

// Register middleware (security headers, CORS, rate limits, health checks)
registerMiddleware(app);

// Register all route modules
registerAuthRoutes(app);
registerComplianceRoutes(app);
registerApprovalRoutes(app);
registerUserRoutes(app);
registerBusinessRoutes(app);
registerExpenseRoutes(app);
registerPartnershipRoutes(app);
registerDpdpRoutes(app);
registerApiDocs(app);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    
    if (!env._validated) {
      try {
        validateEnv(env);
        env._validated = true;
      } catch (e) {
        return new Response(JSON.stringify({ error: 'Configuration error', message: e.message }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    
    // Manual cron trigger (KAN-328). The old chitragupta-cron Worker exposed /run on
    // workers.dev; the consolidated Worker keeps the same contract so an erasure or a
    // report can still be forced without waiting for the 02:00 UTC schedule.
    if (url.pathname === '/run') {
      if (!env.CRON_SECRET || request.headers.get('X-Cron-Secret') !== env.CRON_SECRET) {
        return new Response('Unauthorized', { status: 401 });
      }
      await handleScheduled(null, env);
      return new Response(JSON.stringify({ ok: true, at: new Date().toISOString() }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Auth Hub Discovery & API
    // /openapi.json, /docs, /scalar are API docs. They sit outside /api/*, and without this
    // the SPA fallback answers them with index.html instead of the spec/docs.
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.well-known/') || url.pathname === '/openapi.json' || url.pathname === '/docs' || url.pathname === '/scalar') {
      return app.fetch(request, env, ctx);
    }
    
    // SPA fallback for all other routes (including /auth/v2/* legacy paths)
    const response = await env.ASSETS.fetch(request);
    
    const finalResponse = response.status === 404 && !url.pathname.includes('.')
      ? await env.ASSETS.fetch(new Request(`${url.origin}/index.html`, request))
      : response;
    
    const headers = new Headers(finalResponse.headers);
    for (const [key, value] of Object.entries(securityHeadersForPath(url.pathname))) {
      if (!headers.has(key)) headers.set(key, value);
    }
    
    return new Response(finalResponse.body, { status: finalResponse.status, headers });
  },

  async scheduled(event, env) {
    await handleScheduled(event, env);
  }
};