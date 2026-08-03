import { errorResponse } from '../utils/errors.js';

const BETTER_AUTH_URL = 'http://acharylab.140.245.227.176.nip.io/auth/v2';

export const authMiddleware = async (c, next) => {
  const authHeader = c.req.header('Authorization');
  const cookieToken = c.req.header('Cookie')?.split(';').find(c => c.trim().startsWith('chitragupta_token='))?.split('=')[1];
  const token = authHeader?.startsWith('Bearer ') ? authHeader.split(' ')[1] : cookieToken;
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

    c.set('user', {
      userId: userData.id,
      authUserId,
      email,
      name: userData.name,
      role: userData.role,
      organizationId: userData.organization_id,
      organizations: memberData?.map(m => ({ id: m.business_id, role: m.role })) || [],
    });
    return await next();
  } catch (error) {
    return errorResponse(c, 'UNAUTHORIZED', { message: error.message || 'Invalid or expired token' });
  }
};

export const rbacMiddleware = (requiredPermission) => async (c, next) => {
  const user = c.get('user');
  const RBAC = {
    OWNER: { canDeleteOrg: true, canManageBilling: true, canManageMembers: true, canManageTransactions: true, canManageServices: true, canInviteMembers: true, canViewAll: true },
    ADMIN: { canDeleteOrg: false, canManageBilling: false, canManageMembers: true, canManageTransactions: true, canManageServices: true, canInviteMembers: true, canViewAll: true },
    MEMBER: { canDeleteOrg: false, canManageBilling: false, canManageMembers: false, canManageTransactions: false, canManageServices: false, canInviteMembers: false, canViewAll: false },
  };

  function hasPermission(role, permission) {
    return RBAC[role]?.[permission] ?? false;
  }

  if (!user?.role || !hasPermission(user.role, requiredPermission)) {
    return errorResponse(c, 'INSUFFICIENT_PERMISSION', { message: 'Insufficient permissions', details: { required: requiredPermission } });
  }
  await next();
};
