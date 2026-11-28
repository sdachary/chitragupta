import { errorResponse } from '../utils/errors.js';

const BETTER_AUTH_URL = 'https://api.vayalabs.in/api/auth';

export function extractToken(c) {
  // 1. Authorization: Bearer <token> (legacy)
  const authHeader = c.req.header('Authorization');
  if (authHeader?.startsWith('Bearer ')) return authHeader.split(' ')[1];

  // 2. chitragupta_token cookie (set by backend on login/signup)
  const chitraguptaCookie = c.req.header('Cookie')?.split(';').find(c => c.trim().startsWith('chitragupta_token='))?.split('=')[1];
  if (chitraguptaCookie) return chitraguptaCookie.split('.')[0];

  // 3. Better-Auth session cookie (set via the same-origin proxy). On HTTPS the
  //    real name is `__Secure-better-auth.session_token` — assuming the bare
  //    name makes every session check return 401 and drives the login loop.
  //    Cookie value is `shortToken.signature` (URL-encoded); /verify matches
  //    ONLY the short token.
  const cookies = c.req.header('Cookie')?.split(';').map(x => x.trim()) || [];
  for (const name of ['__Secure-better-auth.session_token', 'better-auth.session_token']) {
    const raw = cookies.find(x => x.startsWith(`${name}=`))?.slice(name.length + 1);
    if (raw) return decodeURIComponent(raw).split('.')[0];
  }

  return null;
}

export const authMiddleware = async (c, next) => {
  const token = extractToken(c);
  if (!token) return errorResponse(c, 'UNAUTHORIZED', { message: 'Authorization token required' });

  try {
    const resp = await fetch(`${BETTER_AUTH_URL}/verify`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!resp.ok) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid or expired token' });
    const data = await resp.json();
    if (!data.valid) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid or expired token' });

    if (data.user?.app && data.user.app !== 'chitragupta') {
      return errorResponse(c, 'UNAUTHORIZED', { message: `Access denied: this account is not registered with chitragupta.` });
    }

    const authUserId = data.user.id;

    const db = (await import('../utils/supabase.js')).getSupabaseAdmin(c.env) || (await import('../utils/supabase.js')).getSupabase(c.env);
    const { data: userData } = await db.from('users').select('id, name, role, organization_id').eq('auth_user_id', authUserId).maybeSingle();

    if (!userData) {
      const email = data.user.email;
      if (email) {
        const { data: byEmail } = await db.from('users').select('id, name, role, organization_id, auth_user_id').eq('email', email).maybeSingle();
        if (byEmail) {
          if (!byEmail.auth_user_id) {
            await db.from('users').update({ auth_user_id: authUserId }).eq('id', byEmail.id);
          }
          const { data: members } = await db.from('business_members').select('business_id, role').eq('user_id', byEmail.id);
          c.set('user', { userId: byEmail.id, authUserId, email, name: byEmail.name, role: byEmail.role, organizationId: byEmail.organization_id, organizations: members?.map(m => ({ id: m.business_id, role: m.role })) || [] });
          return await next();
        }
      }
      return errorResponse(c, 'UNAUTHORIZED', { message: 'User not found' });
    }

    const { data: memberData } = await db.from('business_members').select('business_id, role').eq('user_id', userData.id);
    const email = data.user.email || '';

    // Env allowlist (ADMIN_EMAILS) — verified-email gate: counts ONLY when email_verified=true.
    // Normalize both sides (trim + lowercase) before exact-match. Empty/unset = no env admins.
    const envEmails = ((c.env || process.env || {}).ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    const userEmail = (data.user.email || '').trim().toLowerCase();
    const emailVerified = !!(data.user.email_verified || data.user.emailVerified);
    const isAdminByEnv = emailVerified && envEmails.length > 0 && envEmails.includes(userEmail);

    c.set('user', {
      userId: userData.id,
      authUserId,
      email,
      name: userData.name,
      role: userData.role,
      organizationId: userData.organization_id,
      isAdmin: isAdminByEnv || (userData.role === 'OWNER' || userData.role === 'ADMIN'),
      isAdminByEnv,
      organizations: memberData?.map(m => ({ id: m.business_id, role: m.role })) || [],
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
