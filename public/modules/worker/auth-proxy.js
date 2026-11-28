// Better Auth proxy handler — extracted from _worker.js
import { isHoneypotSubmission } from '../utils/honeypot.js';

const SWALLOW_PATHS = [
  '/api/auth/sign-in/email',
  '/api/auth/sign-up/email',
  '/api/auth/forget-password',
];

const APP_CHECK_PATHS = [
  '/api/auth/sign-in/email',
  '/api/auth/session',
  '/api/auth/sign-up/email',
  '/api/auth/verify',
];

export async function handleAuthProxy(request, env) {
  const url = new URL(request.url);
  const ORADB = env.ORADB_URL || 'https://api.vayalabs.in';
  const baPath = url.pathname.replace(/^\/auth\/v2/, '/api/auth');
  const proxyUrl = `${ORADB}${baPath}${url.search}`;

  const modifiedHeaders = new Headers(request.headers);
  modifiedHeaders.delete('host');
  // Set x-app-name so Better-Auth knows which app this request is for
  modifiedHeaders.set('x-app-name', 'chitragupta');
  // Forward Origin for Better-Auth app derivation (via hostname map)
  const origin = request.headers.get('Origin');
  if (origin) modifiedHeaders.set('Origin', origin);

  // Honeypot: bots POST a hidden `website` field. Swallow server-side —
  // fake success (no session cookie), never touch the auth service.
  if (request.method === 'POST' && SWALLOW_PATHS.some(p => baPath === p)) {
    let raw = null;
    try { raw = JSON.parse(await request.clone().text()); } catch { /* not JSON */ }
    if (isHoneypotSubmission(raw)) {
      const fake = baPath === '/api/auth/forget-password'
        ? { status: true }
        : { user: null, session: null, token: null };
      return new Response(JSON.stringify(fake), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  }

  const response = await fetch(proxyUrl, {
    method: request.method,
    headers: modifiedHeaders,
    body: request.method === 'GET' || request.method === 'HEAD' ? null : await request.arrayBuffer(),
    // Do not follow Better-Auth's 302s: returning them to the browser keeps the
    // URL/asset base correct and shows the success state on the target page.
    redirect: 'manual',
  });

  const rid = crypto.randomUUID().slice(0, 8);

  // App isolation: validate user.app for auth endpoints
  const isAppCheck = APP_CHECK_PATHS.some(p => baPath === p || baPath.startsWith(p));
  if (isAppCheck && response.ok && response.headers.get('content-type')?.includes('json')) {
    const body = await response.json();
    const user = body?.user || body?.data?.user || null;
    const expectedApp = 'chitragupta';
    if (user && user.app !== expectedApp) {
      const errBody = JSON.stringify({
        error: `Access denied: this account is not registered with ${expectedApp}.`,
        meta: { request_id: rid, timestamp: new Date().toISOString() },
      });
      return new Response(errBody, {
        status: 403,
        headers: { 'Content-Type': 'application/json', 'X-Request-Id': rid },
      });
    }
    // forward Set-Cookie headers from Better-Auth (required for session cookie)
    const resHeaders = new Headers({
      'Content-Type': 'application/json',
      'X-Request-Id': rid,
    });
    response.headers.forEach((v, k) => {
      if (k.toLowerCase() === 'set-cookie') resHeaders.append(k, v);
    });
    return new Response(JSON.stringify({ ...body, meta: { request_id: rid, timestamp: new Date().toISOString() } }), {
      status: response.status,
      headers: resHeaders,
    });
  }

  // Generic pass-through — rebuild headers so multi-value Set-Cookie survives
  const newHeaders = new Headers({
    'X-Request-Id': rid,
  });
  response.headers.forEach((v, k) => {
    if (k.toLowerCase() === 'set-cookie') { newHeaders.append(k, v); return; }
    if (!newHeaders.has(k)) newHeaders.set(k, v);
  });
  // Force clear all session cookies on sign-out regardless of Better-Auth response
  if (baPath === '/api/auth/sign-out') {
    // HTTPS uses the __Secure- prefix; missing it leaves the session alive and
    // /login immediately bounces the user back in after logout.
    const clear = [
      'chitragupta_token',
      'better-auth.session_token', 'better-auth.session_data', 'better-auth.dont_remember',
      '__Secure-better-auth.session_token', '__Secure-better-auth.session_data', '__Secure-better-auth.dont_remember',
    ];
    clear.forEach(n => newHeaders.append('Set-Cookie', `${n}=; Path=/; Max-Age=0; SameSite=Lax; Secure`));
  }

  return new Response(response.body, { status: response.status, headers: newHeaders });
}