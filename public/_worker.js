// Worker entry point — thin barrel registering middleware, routes, and handlers.
import { Hono } from 'hono';
import { validateEnv } from '../api/utils/env-validate.js';
import { captureException } from '../api/utils/sentry.js';
import { securityHeaders } from '../api/utils/security-headers.js';
import { registerMiddleware } from '../api/worker/middleware-setup.js';
import { registerAuthRoutes } from '../api/auth/routes.js';
import { registerComplianceRoutes } from '../api/compliance/routes.js';
import { registerApprovalRoutes } from '../api/approvals/routes.js';
import { registerUserRoutes } from '../api/users/routes.js';
import { registerBusinessRoutes } from '../api/business/routes.js';
import { registerDpdpRoutes } from '../api/dpdp/routes.js';
import { registerApiDocs } from '../api/api-docs/index.js';
import { handleAuthProxy } from '../api/worker/auth-proxy.js';
import { handleScheduled } from '../api/worker/scheduled-jobs.js';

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
    
    // Shared auth email links use /api/auth/verify-email; the app's own
    // /api/auth/* routes are registered below, so forward only this path to
    // the Better-Auth proxy (app-level routes stay untouched).
    if (url.pathname === '/api/auth/verify-email' || url.pathname === '/api/auth/verify-email/') {
      return handleAuthProxy(request, env);
    }

    // Auth Hub Discovery & API
    // /openapi.json, /docs, /scalar are API docs. They sit outside /api/*, and without this
    // the SPA fallback answers them with index.html instead of the spec/docs.
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.well-known/') || url.pathname === '/openapi.json' || url.pathname === '/docs' || url.pathname === '/scalar') {
      return app.fetch(request, env, ctx);
    }

    // Better-Auth Proxy (/auth/v2/* -> /api/auth/*)
    if (url.pathname.startsWith('/auth/v2/')) {
      return handleAuthProxy(request, env);
    }

    // Fallback: any unhandled /api/auth/* path -> Better-Auth proxy
    // (catches verify-email with trailing slash, callback, etc.)
    if (url.pathname.startsWith('/api/auth/')) {
      return handleAuthProxy(request, env);
    }
    
    const response = await env.ASSETS.fetch(request);
    
    const finalResponse = response.status === 404 && !url.pathname.includes('.')
      ? await env.ASSETS.fetch(new Request(`${url.origin}/index.html`, request))
      : response;
    
    const headers = new Headers(finalResponse.headers);
    for (const [key, value] of Object.entries(securityHeaders)) {
      if (!headers.has(key)) headers.set(key, value);
    }
    
    return new Response(finalResponse.body, { status: finalResponse.status, headers });
  },

  async scheduled(event, env) {
    await handleScheduled(event, env);
  }
};