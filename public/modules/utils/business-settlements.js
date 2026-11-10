// Business (v1 org) settlement engine — pure compute, extracted from the HTTP
// handler in business/handlers/reports.js so the money math is unit-testable.
//
// NOTE: this branch logic deliberately DIVERGES from utils/legacy-settlements.js
// and approvals/routes.js (e.g. an income received by a non-silent partner with
// no expense partner is a no-op here). Do NOT merge the engines without a
// product decision — see utils/settle.js.
import { distributeAmount } from './settle.js';

export function computeBusinessSettlements(allMembers, txns) {
  const activeMembers = allMembers.filter(m => !m.is_silent);
  if (activeMembers.length < 1) return { income: 0, expense: 0, netProfit: 0, balances: {} };

  const activeOwnershipTotal = activeMembers.reduce((sum, am) => sum + Number(am.ownership_percentage || 0), 0);
  const activeWeight = (am) => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) / activeOwnershipTotal : 1 / activeMembers.length;

  let income = 0;
  let expense = 0;
  const balances = {};
  allMembers.forEach(m => { balances[m.id] = 0; });

  (txns || []).forEach(t => {
    const amount = Number(t.amount || 0);
    if (t.type === 'income') {
      income += amount;
      const revenue = Number(t.revenue_amount || amount || 0);
      const cost = Number(t.cost_amount || 0);
      const profit = revenue - cost;
      const expensePartner = allMembers.find(m => m.id === t.expense_borne_by);
      const revenuePartner = allMembers.find(m => m.id === t.amount_received_by);

      if (!expensePartner && !revenuePartner) return;
      if (expensePartner && !revenuePartner) {
        const expenseVal = cost > 0 ? cost : amount;
        const ownDist = distributeAmount(expenseVal, allMembers, m => Number(m.ownership_percentage || 0));
        for (const m of allMembers) balances[m.id] += m.id === expensePartner.id ? expenseVal - ownDist[m.id] : -ownDist[m.id];
        return;
      }
      if (!expensePartner && revenuePartner) {
        if (!revenuePartner.is_silent) return;
        const revDist = distributeAmount(revenue, activeMembers, activeWeight);
        for (const am of activeMembers) balances[am.id] += revDist[am.id];
        balances[revenuePartner.id] -= revenue;
        return;
      }

      const expSilent = !!expensePartner.is_silent;
      const revSilent = !!revenuePartner.is_silent;
      if (expSilent && revSilent) {
        const profitDist = distributeAmount(profit, activeMembers, activeWeight);
        for (const am of activeMembers) balances[am.id] += profitDist[am.id];
        balances[revenuePartner.id] -= profit;
        return;
      }
      if (expSilent && !revSilent) {
        const costDist = distributeAmount(cost, activeMembers, activeWeight);
        for (const am of activeMembers) balances[am.id] -= costDist[am.id];
        balances[expensePartner.id] += cost;
        return;
      }
      const revDist = distributeAmount(revenue, activeMembers, activeWeight);
      for (const am of activeMembers) balances[am.id] += revDist[am.id];
      balances[revenuePartner.id] -= revenue;
      return;
    }
    if (t.type === 'expense') {
      expense += amount;
      const payerId = t.expense_borne_by || t.partner_id;
      const payer = payerId ? allMembers.find(m => m.id === payerId) : null;
      if (payer) {
        const ownDist = distributeAmount(amount, allMembers, m => Number(m.ownership_percentage || 0));
        for (const m of allMembers) balances[m.id] += m.id === payer.id ? amount - ownDist[m.id] : -ownDist[m.id];
      }
      return;
    }
    if (t.type === 'investment' && t.partner_id && balances[t.partner_id] !== undefined) {
      balances[t.partner_id] += amount;
      return;
    }
    if (t.type === 'withdrawal' && t.partner_id && balances[t.partner_id] !== undefined) {
      balances[t.partner_id] -= amount;
      return;
    }
    if (t.type === 'settlement') {
      if (t.partner_id && balances[t.partner_id] !== undefined) balances[t.partner_id] += amount;
      if (t.amount_received_by && balances[t.amount_received_by] !== undefined) balances[t.amount_received_by] -= amount;
      return;
    }
  });

  return { income, expense, netProfit: income - expense, balances };
}
