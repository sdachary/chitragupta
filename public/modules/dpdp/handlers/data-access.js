import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';
import { getClientIP, getUserAgent } from '../routes.js';

export async function exportDataHandler(c) {
  try {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: profile } = await db.from('users').select('*').eq('id', user.userId).single();
    const { data: memberships } = await db.from('workspace_members')
      .select('*, business:workspace_id(*)').eq('user_id', user.userId);
    const businessIds = memberships?.map(m => m.workspace_id) || [];
    const { data: transactions } = await db.from('transactions')
      .select('*').in('workspace_id', businessIds);
    const { data: consents } = await db.from('consent_records')
      .select('*').eq('user_id', user.userId);
    const { data: auditLogs } = await db.from('audit_logs')
      .select('*').eq('user_id', user.userId);

    await db.from('pii_audit_log').insert({
      user_id: user.userId,
      action: 'data_access_export',
      resource_type: 'account',
      resource_id: user.userId,
      ip_address: getClientIP(c),
      user_agent: getUserAgent(c),
    });

    return c.json({
      exportedAt: new Date().toISOString(),
      user: profile,
      memberships,
      transactions,
      consents,
      auditLogs,
    });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}