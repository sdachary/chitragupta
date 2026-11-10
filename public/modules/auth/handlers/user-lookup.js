// Auth user lookup helpers — shared by login/refresh/signup handlers.

export async function lookupUserByAuthId(db, authUserId) {
  const { data } = await db.from('users').select('id, name, email, role, organization_id').eq('auth_user_id', authUserId).maybeSingle();
  return data;
}

export async function getUserMemberships(db, userId) {
  const { data } = await db.from('business_members').select('business_id, role').eq('user_id', userId);
  return data || [];
}

export async function auditLogin(db, userId, orgId, c) {
  const ipAddress = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For');
  const userAgent = c.req.header('User-Agent');
  try {
    await db.from('audit_logs').insert({
      organization_id: orgId,
      user_id: userId,
      action: 'login',
      entity_type: 'user',
      entity_id: userId,
      ip_address: ipAddress || null,
      user_agent: userAgent || null,
    });
  } catch { /* best-effort audit */ }
}