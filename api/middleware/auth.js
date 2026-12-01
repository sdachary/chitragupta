import { errorResponse } from '../utils/errors.js';
import { verifyLocalToken } from '../utils/auth-local.js';

export function extractToken(c) {
  // 1. Authorization: Bearer <token> (legacy)
  const authHeader = c.req.header('Authorization');
  if (authHeader?.startsWith('Bearer ')) return authHeader.split(' ')[1];

  // 2. chitragupta_token cookie (set by backend on login/signup)
  const chitraguptaCookie = c.req.header('Cookie')?.split(';').find(c => c.trim().startsWith('chitragupta_token='))?.split('=')[1];
  if (chitraguptaCookie) return chitraguptaCookie.split('.')[0];

  // 3. Better-Auth session cookie removed 2026-12-01 (BA decommissioned)
  // Only chitragupta_token cookie is supported now

  return null;
}

export const authMiddleware = async (c, next) => {
  const token = extractToken(c);
  if (!token) return errorResponse(c, 'UNAUTHORIZED', { message: 'Authorization token required' });

  try {
    // Use local JWT verification instead of Better-Auth /verify endpoint
    const payload = await verifyLocalToken(token);
    if (!payload) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid or expired token' });

    const authUserId = payload.sub;

    // Fetch user from local DB
    const { getSupabaseAdmin, getSupabase } = await import('../utils/supabase.js');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: userData } = await db.from('users').select('id, name, role, email, email_verified').eq('id', authUserId).maybeSingle();

    if (!userData) {
      // Fallback: try by email from token payload
      const email = payload.email;
      if (email) {
        const { data: byEmail } = await db.from('users').select('id, name, role, email, email_verified').eq('email', email).maybeSingle();
        if (byEmail) {
          if (!byEmail.auth_user_id) {
            await db.from('users').update({ auth_user_id: authUserId }).eq('id', byEmail.id);
          }
          const { data: members } = await db.from('workspace_members').select('workspace_id, role').eq('user_id', byEmail.id);
          c.set('user', { userId: byEmail.id, authUserId, email, name: byEmail.name, role: byEmail.role, organizationId: null, organizations: members?.map(m => ({ id: m.workspace_id, role: m.role })) || [] });
          return await next();
        }
      }
      return errorResponse(c, 'UNAUTHORIZED', { message: 'User not found' });
    }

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
      authUserId,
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