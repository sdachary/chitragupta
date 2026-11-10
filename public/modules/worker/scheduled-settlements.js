// Settlement schedule processor — thin HTTP handler using shared settlement engine.
import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';
import { computeScheduledSettlement } from './scheduled-settlement-engine.js';

export async function processSettlementSchedules(env) {
  const db = getSupabaseAdmin(env) || getSupabase(env);
  const now = new Date().toISOString();

  try {
    const { data: schedules } = await db.from('settlement_schedules')
      .select('*')
      .eq('is_active', true)
      .lte('next_run_at', now);

    if (!schedules || schedules.length === 0) return;

    for (const schedule of schedules) {
      try {
        const orgId = schedule.organization_id;
        const { data: members } = await db.from('business_members').select('*').eq('organization_id', orgId);
        const { data: txns } = await db.from('transactions').select('*').eq('organization_id', orgId).is('deleted_at', null);
        
        if (!members || members.length < 2) continue;

        const { entries } = computeScheduledSettlement(members || [], txns || []);

        if (entries.length > 0) {
          const settlements = entries.map(e => ({
            business_id: orgId,
            organization_id: orgId,
            type: 'settlement',
            amount: Number(e.amount.toFixed(2)),
            amount_paise: Math.round(e.amount * 100),
            description: `Auto-settlement: ${e.from_name} → ${e.to_name}`,
            partner_id: e.from_id,
            amount_received_by: e.to_id,
            created_at: now
          }));
          await db.from('transactions').insert(settlements);
        }

        await db.from('settlement_schedules').update({
          last_run_at: now,
          next_run_at: null
        }).eq('id', schedule.id);

      } catch (scheduleErr) {
        console.error(`  ❌ Failed to process schedule ${schedule.id}:`, scheduleErr.message);
      }
    }
  } catch (err) {
    console.error('❌ Settlement schedule processing failed:', err.message);
  }
}