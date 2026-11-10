// Legacy settlement engine — pure compute, extracted from the HTTP handler so the
// money math is unit-testable. Semantics frozen to the legacy endpoint
// (GET /api/businesses/:businessId/settlements/calculate). Operates on raw
// business_members / transactions rows; returns the legacy response payload.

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
  let totalIncome = 0;
  let totalExpense = 0;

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

  txns.forEach(t => {
    const amount = Number(t.amount || 0);

    if (t.type === 'income') {
      const revenue = Number(t.revenue_amount || amount || 0);
      const cost = Number(t.cost_amount || 0);
      const profit = revenue - cost;

      totalIncome += revenue;
      totalExpense += cost;

      members.forEach(m => {
        profitShares[m.id] += profit * (Number(m.ownership_percentage) / 100);
      });

      if (t.expense_borne_by && expensesPaid[t.expense_borne_by] !== undefined) {
        expensesPaid[t.expense_borne_by] += cost;
      }

      if (t.amount_received_by && revenueReceived[t.amount_received_by] !== undefined) {
        revenueReceived[t.amount_received_by] += revenue;
      }
    } else if (t.type === 'expense') {
      totalExpense += amount;

      members.forEach(m => {
        profitShares[m.id] -= amount * (Number(m.ownership_percentage) / 100);
      });

      const payerId = t.expense_borne_by || t.partner_id;
      if (payerId && expensesPaid[payerId] !== undefined) {
        expensesPaid[payerId] += amount;
      }
    } else if (t.type === 'investment' && t.partner_id) {
      if (investments[t.partner_id] !== undefined) {
        investments[t.partner_id] += amount;
      }
    } else if (t.type === 'withdrawal' && t.partner_id) {
      if (withdrawals[t.partner_id] !== undefined) {
        withdrawals[t.partner_id] += amount;
      }
    } else if (t.type === 'settlement') {
      if (t.partner_id && settlementAdjustments[t.partner_id] !== undefined) {
        settlementAdjustments[t.partner_id] += amount;
      }
      if (t.amount_received_by && settlementAdjustments[t.amount_received_by] !== undefined) {
        settlementAdjustments[t.amount_received_by] -= amount;
      }
    }
  });

  const expectedExpenseShare = {};
  const operationalBalances = {};
  const profitBalances = {};
  const balances = {};

  members.forEach(m => {
    const sharePct = Number(m.ownership_percentage) / 100;
    expectedExpenseShare[m.id] = totalExpense * sharePct;

    operationalBalances[m.id] = expensesPaid[m.id] - expectedExpenseShare[m.id] + settlementAdjustments[m.id];
    profitBalances[m.id] = profitShares[m.id] - withdrawals[m.id] + investments[m.id];
    balances[m.id] = operationalBalances[m.id];
  });

  return {
    income: totalIncome,
    expense: totalExpense,
    netProfit: totalIncome - totalExpense,
    balances,
    operationalBalances,
    expectedExpenseShare,
    expensesPaid,
    profitShares,
    withdrawals,
    profitBalances,
    p2pSettlements: matchP2PSettlements(operationalBalances, members)
  };
}
