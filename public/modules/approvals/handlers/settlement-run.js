// Approvals settlement run handler — thin HTTP wrapper using pure compute engine.
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';
import { computeApprovalsBalances, matchApprovalsP2PSettlements } from './settlement-balance-calc.js';

export async function runSettlementHandler(c) {
  const orgId = c.req.param('org_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  try {
    const { data: members } = await db.from('business_members').select('*').eq('business_id', orgId);
    const { data: txns } = await db.from('transactions').select('*').eq('business_id', orgId).is('deleted_at', null);
    if (!members || members.length < 2) return errorResponse(c, 'INVALID_INPUT', { message: 'Need at least 2 partners to settle' });

    const { balances } = computeApprovalsBalances(members || [], txns || []);
    const { entries } = matchApprovalsP2PSettlements(members || [], balances);

    // Create settlement transactions
    const settlements = entries.map(e => ({
      business_id: orgId,
      organization_id: orgId,
      type: 'settlement',
      amount: Number(e.amount.toFixed(2)),
      amount_paise: Math.round(e.amount * 100),
      description: `Settlement: ${e.from_name} \u2192 ${e.to_name}`,
      partner_id: e.from_id,
      amount_received_by: e.to_id,
      created_at: new Date().toISOString(),
    }));

    if (settlements.length === 0) return c.json({ message: 'Books are already balanced', entries: [] });

    const { data: inserted, error } = await db.from('transactions').insert(settlements).select();
    if (error) throw error;

    // Update schedule last_run_at if triggered by schedule
    const scheduleId = c.req.query('schedule_id');
    if (scheduleId) {
      await db.from('settlement_schedules').update({ last_run_at: new Date().toISOString() }).eq('id', scheduleId);
    }

    // Notify partners via email
    try {
      const { sendEmail } = await import('../../utils/email.js');
      const org = await db.from('organizations').select('name').eq('id', orgId).single();
      const entrySummary = entries.map(e => `${e.from_name} \u2192 ${e.to_name}: \u20B9${e.amount.toFixed(2)}`).join('<br>');
      const { data: orgUsers } = await db.from('users').select('email').in('organization_id', [orgId]);
      if (orgUsers) {
        const emails = [...new Set(orgUsers.map(u => u.email).filter(Boolean))];
        for (const email of emails) {
          sendEmail(c.env, {
            to: email,
            subject: `Settlement executed for ${org.data?.name || 'your business'}`,
            html: `<p>Settlement has been executed for <strong>${org.data?.name || 'your business'}</strong>.</p><p><strong>Settlement Entries:</strong></p>${entrySummary}<p>Check your dashboard for details.</p>`,
          });
        }
      }
    } catch { /* best-effort audit */ }

    return c.json({ message: 'Settlement executed', entries: entries.length, transactions: inserted }, 201);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}