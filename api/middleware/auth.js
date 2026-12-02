import { errorResponse } from '../utils/errors.js';
import { getSession } from '../utils/auth-local.js';

const COOKIE_NAME = 'chitragupta_token';

export function extractToken(c) {
  // 1. Authorization: Bearer <token>
  const authHeader = c.req.header('Authorization');
  if (authHeader?.startsWith('Bearer ')) return authHeader.slice(7).trim();

  // 2. chitragupta_token cookie (set by backend on login/signup).
  //    The whole value is the session token — it is opaque base64url and must
  //    not be truncated (KAN-123).
  const cookie = c.req.header('Cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith(`${COOKIE_NAME}=`));
  if (cookie) return cookie.slice(COOKIE_NAME.length + 1);

  // 3. Better-Auth session cookie removed 2026-12-01 (BA decommissioned)
  // Only chitragupta_token cookie is supported now

  return null;
}

export const authMiddleware = async (c, next) => {
  const token = extractToken(c);
  if (!token) return errorResponse(c, 'UNAUTHORIZED', { message: 'Authorization token required' });

  try {
    // Sessions are opaque tokens stored hashed in chitragupta.sessions.
    const session = await getSession(c.env, token);
    if (!session) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid or expired token' });

    const userId = session.userId;

    // Fetch user from local DB
    const { getSupabaseAdmin, getSupabase } = await import('../utils/supabase.js');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: userData, error: userError } = await db.from('users').select('id, name, role, email, email_verified').eq('id', userId).maybeSingle();

    if (userError) {
      console.error('[authMiddleware] user lookup failed:', userError.message);
      return errorResponse(c, 'INTERNAL_ERROR', { message: 'User lookup failed' });
    }
    if (!userData) return errorResponse(c, 'UNAUTHORIZED', { message: 'User not found' });

    const { data: memberData } = await db.from('workspace_members').select('workspace_id, role').eq('user_id', userData.id);
    const email = userData.email || '';

    // Env allowlist (ADMIN_EMAILS) — verified-email gate: counts ONLY when email_verified=true.
    // Normalize both sides (trim + lowercase) before exact-match. Empty/unset = no env admins.
    const envEmails = ((c.env || process.env || {}).ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    const userEmail = (userData.email || '').trim().toLowerCase();
    const emailVerified = !!userData.email_verified;
    const isAdminByEnv = emailVerified && envEmails.length > 0 && envEmails.includes(userEmail);

    c.set('user', {
      userId: userData.id,
      authUserId: userData.id,
      email,
      name: userData.name,
      role: userData.role,
      organizationId: null,
      isAdmin: isAdminByEnv || (userData.role === 'OWNER' || userData.role === 'ADMIN'),
      isAdminByEnv,
      organizations: memberData?.map(m => ({ id: m.workspace_id, role: m.role })) || [],
    });
    return await next();
  } catch (error) {
    return errorResponse(c, 'UNAUTHORIZED', { message: error.message || 'Invalid or expired token' });
  }
};

export const rbacMiddleware = (requiredPermission) => async (c, next) => {
  const user = c.get('user');
  const membership = c.get('membership');
  const role = membership?.role || user.role;
  const RBAC = {
    OWNER: { canDeleteOrg: true, canManageBilling: true, canManageMembers: true, canManageTransactions: true, canManageServices: true, canInviteMembers: true, canViewAll: true, canManageSettings: true },
    ADMIN: { canDeleteOrg: false, canManageBilling: false, canManageMembers: true, canManageTransactions: true, canManageServices: true, canInviteMembers: true, canViewAll: true, canManageSettings: true },
    MEMBER: { canDeleteOrg: false, canManageBilling: false, canManageMembers: false, canManageTransactions: false, canManageServices: false, canInviteMembers: false, canViewAll: false },
  };

  function hasPermission(role, permission) {
    return RBAC[role]?.[permission] ?? false;
  }

  if (user.isAdminByEnv) return await next();
  if (!role || !hasPermission(role, requiredPermission)) {
    return errorResponse(c, 'INSUFFICIENT_PERMISSION', { message: 'Insufficient permissions', details: { required: requiredPermission } });
  }
  await next();
};