// DPDP deletion request processor — extracted from scheduled-jobs.js
import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';

export async function processDeletionRequests(env) {
  const db = getSupabaseAdmin(env) || getSupabase(env);
  const now = new Date().toISOString();

  try {
    const { data: requests } = await db.from('deletion_requests')
      .select('*')
      .in('status', ['pending', 'exported'])
      .lte('scheduled_for', now);

    if (!requests || requests.length === 0) return;

    for (const req of requests) {
      try {
        const { data: memberships } = await db.from('business_members').select('organization_id').eq('user_id', req.user_id);
        const orgIds = memberships?.map(m => m.organization_id) || [];

        if (req.status === 'pending') {
          await db.from('deletion_requests').update({ status: 'exporting', updated_at: now }).eq('id', req.id);
          await db.from('deletion_requests').update({ status: 'exported', updated_at: now }).eq('id', req.id);
        }

        await db.from('deletion_requests').update({ status: 'deleting', updated_at: now }).eq('id', req.id);

        if (orgIds.length > 0) {
          await db.from('transactions').delete().in('organization_id', orgIds);
          await db.from('business_members').delete().eq('user_id', req.user_id);
        }

        await db.from('budgets').delete().in('organization_id', orgIds);
        await db.from('settlement_schedules').delete().in('organization_id', orgIds);
        await db.from('consent_records').delete().eq('user_id', req.user_id);
        await db.from('grievances').delete().eq('user_id', req.user_id);
        await db.from('pii_audit_log').delete().eq('user_id', req.user_id);

        await db.from('deletion_requests').update({
          status: 'deleted', completed_at: now, updated_at: now
        }).eq('id', req.id);

      } catch (reqErr) {
        console.error(`  ❌ Failed deletion request ${req.id}:`, reqErr.message);
        await db.from('deletion_requests').update({ status: 'failed', updated_at: now }).eq('id', req.id);
      }
    }
  } catch (err) {
    console.error('❌ Deletion processing failed:', err.message);
  }
}