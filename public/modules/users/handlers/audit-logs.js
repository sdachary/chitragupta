import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';

export async function getAuditLogsHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const action = c.req.query('action');
  const entity = c.req.query('entity');
  const startDate = c.req.query('start_date');
  const endDate = c.req.query('end_date');
  const limit = parseInt(c.req.query('limit')) || 100;
  const offset = parseInt(c.req.query('offset')) || 0;

  let query = db.from('audit_logs').select('*', { count: 'exact' }).eq('organization_id', orgId).order('created_at', { ascending: false }).range(offset, offset + limit - 1);

  if (action) query = query.eq('action', action);
  if (entity) query = query.eq('entity_type', entity);
  if (startDate) query = query.gte('created_at', startDate);
  if (endDate) query = query.lte('created_at', endDate + 'T23:59:59');

  const { data, error, count } = await query;
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

  const { data: users } = await db.from('users').select('id, email, name').in('id', (data || []).map(l => l.user_id));
  const userMap = new Map((users || []).map(u => [u.id, u]));

  const logs = (data || []).map(log => ({
    id: log.id,
    action: log.action,
    entity_type: log.entity_type,
    entity_id: log.entity_id,
    old_values: log.old_values,
    new_values: log.new_values,
    ip_address: log.ip_address,
    user_agent: log.user_agent,
    created_at: log.created_at,
    user: userMap.get(log.user_id) || null
  }));

  return c.json({ logs, total: count, limit, offset });
}