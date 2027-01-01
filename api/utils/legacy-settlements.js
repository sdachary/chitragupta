// Legacy settlement engine — pure compute, extracted from the HTTP handler so the
// money math is unit-testable. Semantics frozen to the legacy endpoint
// (GET /api/businesses/:businessId/settlements/calculate). Operates on raw
// business_members / transactions rows; returns the legacy response payload.

function initLegacyAccumulators(members) {
  const expensesPaid = {};
  const revenueReceived = {};
  const profitShares = {};
  const withdrawals = {};
  const investments = {};
  const settlementAdjustments = {};

  members.forEach(m => {
    expensesPaid[m.id] = 0;
    revenueReceived[m.id] = 0;
    profitShares[m.id] = 0;
    withdrawals[m.id] = 0;
    investments[m.id] = 0;
    settlementAdjustments[m.id] = 0;
  });

  return { expensesPaid, revenueReceived, profitShares, withdrawals, investments, settlementAdjustments };
}

function processLegacyIncome(t, members, acc, totals) {
  const amount = Number(t.amount || 0);
  const revenue = Number(t.revenue_amount || amount || 0);
  const cost = Number(t.cost_amount || 0);
  const profit = revenue - cost;

  totals.totalIncome += revenue;
  totals.totalExpense += cost;

  members.forEach(m => {
    acc.profitShares[m.id] += profit * (Number(m.ownership_percentage) / 100);
  });

  if (t.expense_borne_by && acc.expensesPaid[t.expense_borne_by] !== undefined) {
    acc.expensesPaid[t.expense_borne_by] += cost;
  }

  if (t.amount_received_by && acc.revenueReceived[t.amount_received_by] !== undefined) {
    acc.revenueReceived[t.amount_received_by] += revenue;
  }
}

function processLegacyExpense(t, members, acc, totals) {
  const amount = Number(t.amount || 0);
  totals.totalExpense += amount;

  members.forEach(m => {
    acc.profitShares[m.id] -= amount * (Number(m.ownership_percentage) / 100);
  });

  const payerId = t.expense_borne_by || t.partner_id;
  if (payerId && acc.expensesPaid[payerId] !== undefined) {
    acc.expensesPaid[payerId] += amount;
  }
}

function processLegacyInvestment(t, acc) {
  const amount = Number(t.amount || 0);
  if (t.partner_id && acc.investments[t.partner_id] !== undefined) {
    acc.investments[t.partner_id] += amount;
  }
}

function processLegacyWithdrawal(t, acc) {
  const amount = Number(t.amount || 0);
  if (t.partner_id && acc.withdrawals[t.partner_id] !== undefined) {
    acc.withdrawals[t.partner_id] += amount;
  }
}

function processLegacySettlement(t, acc) {
  const amount = Number(t.amount || 0);
  if (t.partner_id && acc.settlementAdjustments[t.partner_id] !== undefined) {
    acc.settlementAdjustments[t.partner_id] += amount;
  }
  if (t.amount_received_by && acc.settlementAdjustments[t.amount_received_by] !== undefined) {
    acc.settlementAdjustments[t.amount_received_by] -= amount;
  }
}

function computeLegacyBalances(members, acc, totals) {
  const expectedExpenseShare = {};
  const operationalBalances = {};
  const profitBalances = {};
  const balances = {};

  members.forEach(m => {
    const sharePct = Number(m.ownership_percentage) / 100;
    expectedExpenseShare[m.id] = totals.totalExpense * sharePct;

    operationalBalances[m.id] = acc.expensesPaid[m.id] - expectedExpenseShare[m.id] + acc.settlementAdjustments[m.id];
    profitBalances[m.id] = acc.profitShares[m.id] - acc.withdrawals[m.id] + acc.investments[m.id];
    balances[m.id] = operationalBalances[m.id];
  });

  return { expectedExpenseShare, operationalBalances, profitBalances, balances };
}

/** Greedy largest-first matching is NOT used: legacy order is insertion order
 *  of the balances object. Frozen to the legacy endpoint's behaviour. */
function matchP2PSettlements(operationalBalances, members) {
  const p2pSettlements = [];
  const debtors = [];
  const creditors = [];

  Object.entries(operationalBalances).forEach(([id, balance]) => {
    if (balance < -0.01) debtors.push({ id, amount: Math.abs(balance) });
    else if (balance > 0.01) creditors.push({ id, amount: balance });
  });

  let dIdx = 0, cIdx = 0;
  while (dIdx < debtors.length && cIdx < creditors.length) {
    const d = debtors[dIdx];
    const c = creditors[cIdx];
    const settlementAmount = Math.min(d.amount, c.amount);

    p2pSettlements.push({
      from: d.id,
      to: c.id,
      amount: settlementAmount,
      fromName: members.find(m => m.id === d.id)?.member_name || 'Partner',
      toName: members.find(m => m.id === c.id)?.member_name || 'Partner'
    });

    d.amount -= settlementAmount;
    c.amount -= settlementAmount;

    if (d.amount < 0.01) dIdx++;
    if (c.amount < 0.01) cIdx++;
  }

  return p2pSettlements;
}

export function computeLegacySettlements(members, txns) {
  const totals = { totalIncome: 0, totalExpense: 0 };
  const acc = initLegacyAccumulators(members);

  (txns || []).forEach(t => {
    switch (t.type) {
      case 'income':
        processLegacyIncome(t, members, acc, totals);
        break;
      case 'expense':
        processLegacyExpense(t, members, acc, totals);
        break;
      case 'investment':
        processLegacyInvestment(t, acc);
        break;
      case 'withdrawal':
        processLegacyWithdrawal(t, acc);
        break;
      case 'settlement':
        processLegacySettlement(t, acc);
        break;
    }
  });

  const { expectedExpenseShare, operationalBalances, profitBalances, balances } = computeLegacyBalances(members, acc, totals);

  return {
    income: totals.totalIncome,
    expense: totals.totalExpense,
    netProfit: totals.totalIncome - totals.totalExpense,
    balances,
    operationalBalances,
    expectedExpenseShare,
    expensesPaid: acc.expensesPaid,
    profitShares: acc.profitShares,
    withdrawals: acc.withdrawals,
    profitBalances,
    p2pSettlements: matchP2PSettlements(operationalBalances, members),
  };
}