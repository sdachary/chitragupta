// Recurring transaction processor — extracted from scheduled-jobs.js
import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';

export async function processRecurringTransactions(env) {
  const db = getSupabaseAdmin(env) || getSupabase(env);
  const today = new Date().toISOString().split('T')[0];

  try {
    const { data: recurring } = await db.from('recurring_transactions')
      .select('*')
      .eq('is_active', true)
      .lte('next_occurrence', today);

    if (!recurring || recurring.length === 0) return;

    for (const rt of recurring) {
      try {
        const { error: txnErr } = await db.from('transactions').insert({
          organization_id: rt.organization_id,
          business_id: rt.organization_id,
          type: rt.type,
          amount: Number(rt.amount),
          description: rt.description || `Recurring: ${rt.frequency}`,
          partner_id: rt.partner_id,
          service_id: rt.service_id,
          created_by: rt.created_by,
        });
        if (txnErr) { console.error(`  ❌ Failed to create txn for recurring ${rt.id}:`, txnErr.message); continue; }

        const nextDate = new Date(rt.next_occurrence);
        switch (rt.frequency) {
          case 'daily': nextDate.setDate(nextDate.getDate() + 1); break;
          case 'weekly': nextDate.setDate(nextDate.getDate() + 7); break;
          case 'monthly':
            nextDate.setMonth(nextDate.getMonth() + 1);
            if (rt.day_of_month) nextDate.setDate(rt.day_of_month);
            break;
          case 'yearly': nextDate.setFullYear(nextDate.getFullYear() + 1); break;
        }

        const newCount = (rt.occurrences_count || 0) + 1;
        const shouldDeactivate = (rt.max_occurrences && newCount >= rt.max_occurrences) ||
          (rt.end_date && nextDate > new Date(rt.end_date));

        await db.from('recurring_transactions').update({
          occurrences_count: newCount,
          next_occurrence: nextDate.toISOString().split('T')[0],
          is_active: shouldDeactivate ? false : true,
          updated_at: new Date().toISOString(),
        }).eq('id', rt.id);

      } catch (rtErr) {
        console.error(`  ❌ Failed recurring txn ${rt.id}:`, rtErr.message);
      }
    }
  } catch (err) {
    console.error('❌ Recurring transaction processing failed:', err.message);
  }
}