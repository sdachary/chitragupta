import { getSupabaseAdmin } from './supabase.js';

async function logAudit(c, action, entityType, entityId, oldValues, newValues) {
  const user = c.get('user');
  const orgId = c.get('organizationId');
  if (!user || !orgId) return;
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const ipAddress = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || c.req.header('Remote-Addr');
  const userAgent = c.req.header('User-Agent');
  await db.from('audit_logs').insert({
    organization_id: orgId,
    user_id: user.userId,
    action,
    entity_type: entityType,
    entity_id: entityId,
    old_values: oldValues || null,
    new_values: newValues || null,
    ip_address: ipAddress || null,
    user_agent: userAgent || null
  });
}

export { logAudit };
