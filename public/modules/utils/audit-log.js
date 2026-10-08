import { getSupabaseAdmin, getSupabase } from './supabase.js';

export async function logAudit(c, action, entityType, entityId, oldValues, newValues) {
  const user = c.get('user');
  const orgId = c.get('organizationId');
  if (!user || !orgId) return;
  const ipAddress = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || c.req.header('Remote-Addr') || null;
  const userAgent = c.req.header('User-Agent') || null;
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  await db.from('audit_logs').insert({
    organization_id: orgId,
    user_id: user.userId,
    action,
    entity_type: entityType,
    entity_id: entityId,
    old_values: oldValues || null,
    new_values: newValues || null,
    ip_address: ipAddress,
    user_agent: userAgent,
    change_reason: (user.isAdmin || user.role === 'OWNER' || user.role === 'ADMIN') ? ' [via: env-allowlist]' : ' [via: db-flag]'
  });
}
