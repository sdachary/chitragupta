import { errorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';
import { localSession, localSignOut } from './better-auth.js';

export async function getAuthUserHandler(c) {
  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return errorResponse(c, 'UNAUTHORIZED', { message: 'Token required' });
  const token = authHeader.split(' ')[1];

  const baRes = await localSession(c.env, token);
  if (!baRes.ok) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid token' });
  return c.json(baRes.data);
}

export async function logoutHandler(c) {
  try {
    const authHeader = c.req.header('Authorization');
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      await localSignOut(c.env, token).catch(() => {});
    }
    await logAudit(c, 'logout', 'user', c.get('user')?.userId || 'unknown').catch(() => {});
    return c.json({ success: true });
  } catch {
    return c.json({ success: true });
  }
}

export async function ensureAuthUserHandler(c) {
  return c.json({ success: true });
}