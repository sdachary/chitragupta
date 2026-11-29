// Approvals settlement balance calculation — pure helpers for computeApprovalsSettlement.
// This is the THIRD variant (different branch logic from legacy-settlements.js
// and business-settlements.js). Do NOT merge without a product decision.
// Uses sort-by-balance matcher (greedy largest-first), not insertion-order.
import { distributeAmount } from '../../utils/settle.js';

function computeIncomeBalance(t, allMembers, activeMembers, activeOwnershipTotal, balances) {
  const amount = Number(t.amount || 0);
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
}

function computeExpenseBalance(t, allMembers, balances) {
  const amount = Number(t.amount || 0);
  const payerId = t.expense_borne_by || t.partner_id;
  const payer = payerId ? allMembers.find(m => m.id === payerId) : null;
  if (payer) {
    const ownDist = distributeAmount(amount, allMembers, m => Number(m.ownership_percentage || 0));
    for (const m of allMembers) balances[m.id] += m.id === payer.id ? amount - ownDist[m.id] : -ownDist[m.id];
  }
}

function computeInvestmentBalance(t, balances) {
  const amount = Number(t.amount || 0);
  if (t.partner_id && balances[t.partner_id] !== undefined) balances[t.partner_id] += amount;
}

function computeWithdrawalBalance(t, balances) {
  const amount = Number(t.amount || 0);
  if (t.partner_id && balances[t.partner_id] !== undefined) balances[t.partner_id] -= amount;
}

function computeSettlementBalance(t, balances) {
  const amount = Number(t.amount || 0);
  if (t.partner_id && balances[t.partner_id] !== undefined) balances[t.partner_id] += amount;
  if (t.amount_received_by && balances[t.amount_received_by] !== undefined) balances[t.amount_received_by] -= amount;
}

export function computeApprovalsBalances(allMembers, txns) {
  const activeMembers = allMembers.filter(m => !m.is_silent);
  if (activeMembers.length < 1) return { balances: {} };

  const activeOwnershipTotal = activeMembers.reduce((sum, am) => sum + Number(am.ownership_percentage || 0), 0);

  const balances = {};
  allMembers.forEach(m => { balances[m.id] = 0; });

  (txns || []).forEach(t => {
    switch (t.type) {
      case 'income':
        computeIncomeBalance(t, allMembers, activeMembers, activeOwnershipTotal, balances);
        break;
      case 'expense':
        computeExpenseBalance(t, allMembers, balances);
        break;
      case 'investment':
        computeInvestmentBalance(t, balances);
        break;
      case 'withdrawal':
        computeWithdrawalBalance(t, balances);
        break;
      case 'settlement':
        computeSettlementBalance(t, balances);
        break;
    }
  });

  return { balances };
}

export function matchApprovalsP2PSettlements(allMembers, balances) {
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
  return { entries };
}