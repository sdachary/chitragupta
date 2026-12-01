// Local auth proxy handler — replaces Better-Auth proxy (decommissioned 2026-12-01).
// This file is kept for backward compatibility but no longer proxies to Better-Auth.
// The local auth routes are registered via registerAuthRoutes() in auth/routes.js.

import { isHoneypotSubmission } from '../utils/honeypot.js';

// This is a no-op — local auth routes handle everything now.
// The /auth/v2/* legacy paths fall through to SPA and are handled client-side.
export async function handleAuthProxy(request, env) {
  // Should not be called anymore — local routes handle /api/auth/*
  // Return 404 so the SPA fallback can handle it
  return new Response(JSON.stringify({ error: 'Not found' }), {
    status: 404,
    headers: { 'Content-Type': 'application/json' }
  });
}