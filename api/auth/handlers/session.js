import { errorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';
import { extractToken } from '../../middleware/auth.js';
import { localSession, localSignOut } from './better-auth.js';

export async function getAuthUserHandler(c) {
  // Bearer header or the chitragupta_token cookie. The cookie is HttpOnly, so
  // the browser cannot read it — it sends it and the server resolves it.
  const token = extractToken(c);
  if (!token) return errorResponse(c, 'UNAUTHORIZED', { message: 'Token required' });

  const baRes = await localSession(c.env, token);
  if (!baRes.ok) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid token' });
  return c.json(baRes.data);
}

export async function logoutHandler(c) {
  try {
    const token = extractToken(c);
    if (token) await localSignOut(c.env, token).catch(() => {});
    // The session cookie is HttpOnly — only the server can clear it.
    c.header('Set-Cookie', 'chitragupta_token=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
    await logAudit(c, 'logout', 'user', c.get('user')?.userId || 'unknown').catch(() => {});
    return c.json({ success: true });
  } catch {
    return c.json({ success: true });
  }
}

export async function ensureAuthUserHandler(c) {
  return c.json({ success: true });
}