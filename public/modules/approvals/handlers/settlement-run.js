// Approvals settlement engine — pure compute, extracted from the HTTP handler.
// This is the THIRD variant (different branch logic from legacy-settlements.js
// and business-settlements.js). Do NOT merge without a product decision.
// Uses sort-by-balance matcher (greedy largest-first), not insertion-order.
import { distributeAmount } from '../../utils/settle.js';

/** Compute balances + greedy P2P entries for approvals settlement run. */
export function computeApprovalsSettlement(allMembers, txns) {
  const activeMembers = allMembers.filter(m => !m.is_silent);
  if (activeMembers.length < 1) return { balances: {}, entries: [] };

  const activeOwnershipTotal = activeMembers.reduce((sum, am) => sum + Number(am.ownership_percentage || 0), 0);

  const balances = {};
  allMembers.forEach(m => { balances[m.id] = 0; });

  (txns || []).forEach(t => {
    const amount = Number(t.amount || 0);

    if (t.type === 'income') {
      const revenue = Number(t.revenue_amount || amount || 0);
      const cost = Number(t.cost_amount || 0);
      const profit = revenue - cost;

      const expensePartner = t.expense_borne_by ? allMembers.find(m => m.id === t.expense_borne_by) : null;
      const revenuePartner = t.amount_received_by ? allMembers.find(m => m.id === t.amount_received_by) : null;

      if (!expensePartner && !revenuePartner) return;
      if (expensePartner && !revenuePartner) {
        const expenseVal = cost > 0 ? cost : amount;
        const ownDist = distributeAmount(expenseVal, allMembers, m => Number(m.ownership_percentage || 0));
        for (const m of allMembers) balances[m.id] += m.id === expensePartner.id ? expenseVal - ownDist[m.id] : -ownDist[m.id];
        return;
      }
      if (!expensePartner && revenuePartner) {
        const weightFn = (am) => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1;
        const revDist = distributeAmount(revenue, activeMembers, weightFn);
        for (const am of activeMembers) balances[am.id] += revDist[am.id];
        if (!revenuePartner.is_silent) return;
        balances[revenuePartner.id] -= revenue;
        return;
      }

      const expSilent = !!expensePartner.is_silent;
      const revSilent = !!revenuePartner.is_silent;

      if (expSilent && revSilent) {
        const weightFn = (am) => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1;
        const profitDist = distributeAmount(profit, activeMembers, weightFn);
        for (const am of activeMembers) balances[am.id] += profitDist[am.id];
        balances[revenuePartner.id] -= profit;
        return;
      }
      if (expSilent && !revSilent) {
        const weightFn = (am) => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1;
        const costDist = distributeAmount(cost, activeMembers, weightFn);
        for (const am of activeMembers) balances[am.id] -= costDist[am.id];
        balances[expensePartner.id] += cost;
        return;
      }
      if (!expSilent && !revSilent) {
        // Both active — no external settlement needed
        return;
      }
      const weightFn = (am) => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1;
      const revDist = distributeAmount(revenue, activeMembers, weightFn);
      for (const am of activeMembers) balances[am.id] += revDist[am.id];
      balances[revenuePartner.id] -= revenue;
      return;
    }
    if (t.type === 'expense') {
      const payerId = t.expense_borne_by || t.partner_id;
      const payer = payerId ? allMembers.find(m => m.id === payerId) : null;
      if (payer) {
        const ownDist = distributeAmount(amount, allMembers, m => Number(m.ownership_percentage || 0));
        for (const m of allMembers) balances[m.id] += m.id === payer.id ? amount - ownDist[m.id] : -ownDist[m.id];
      }
      return;
    }
    if (t.type === 'investment' && t.partner_id) {
      if (balances[t.partner_id] !== undefined) balances[t.partner_id] += amount;
      return;
    }
    if (t.type === 'withdrawal' && t.partner_id) {
      if (balances[t.partner_id] !== undefined) balances[t.partner_id] -= amount;
      return;
    }
    if (t.type === 'settlement') {
      if (t.partner_id && balances[t.partner_id] !== undefined) balances[t.partner_id] += amount;
      if (t.amount_received_by && balances[t.amount_received_by] !== undefined) balances[t.amount_received_by] -= amount;
      return;
    }
  });

  // Sort-by-balance matcher (greedy largest-first) — different from legacy insertion-order
  const entries = [];
  const sorted = [...allMembers].sort((a, b) => balances[a.id] - balances[b.id]);
  let i = 0, j = sorted.length - 1;
  while (i < j) {
    const debtor = sorted[i];
    const creditor = sorted[j];
    const debt = -balances[debtor.id];
    const credit = balances[creditor.id];
    if (debt <= 0.01) { i++; continue; }
    if (credit <= 0.01) { j--; continue; }
    const amount = Math.min(debt, credit);
    if (amount > 0.01) entries.push({
      from_id: debtor.id,
      to_id: creditor.id,
      from_name: debtor.member_name,
      to_name: creditor.member_name,
      amount,
    });
    balances[debtor.id] += amount;
    balances[creditor.id] -= amount;
    if (Math.abs(balances[debtor.id]) < 0.01) i++;
    if (Math.abs(balances[creditor.id]) < 0.01) j--;
  }

  return { balances, entries };
}

import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';

export async function runSettlementHandler(c) {
  const orgId = c.req.param('org_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  try {
    const { data: members } = await db.from('business_members').select('*').eq('business_id', orgId);
    const { data: txns } = await db.from('transactions').select('*').eq('business_id', orgId).is('deleted_at', null);
    if (!members || members.length < 2) return errorResponse(c, 'INVALID_INPUT', { message: 'Need at least 2 partners to settle' });

    const { entries } = computeApprovalsSettlement(members || [], txns || []);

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