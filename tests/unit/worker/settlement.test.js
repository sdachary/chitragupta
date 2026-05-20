import { describe, it, expect } from '@jest/globals';

function calculateBalances(members, txns) {
  const activeMembers = members.filter(m => !m.is_silent);
  const activeOwnershipTotal = activeMembers.reduce((sum, am) => sum + Number(am.ownership_percentage || 0), 0);
  const activeWeight = (am) => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) / activeOwnershipTotal : 1 / activeMembers.length;

  const balances = {};
  members.forEach(m => { balances[m.id] = 0; });

  txns.forEach(t => {
    const amount = Number(t.amount || 0);
    if (t.type === 'income') {
      const revenue = Number(t.revenue_amount || amount || 0);
      const cost = Number(t.cost_amount || 0);
      const profit = revenue - cost;

      const expensePartner = t.expense_borne_by ? members.find(m => m.id === t.expense_borne_by) : null;
      const revenuePartner = t.amount_received_by ? members.find(m => m.id === t.amount_received_by) : null;

      if (expensePartner && revenuePartner) {
        const expSilent = !!expensePartner.is_silent;
        const revSilent = !!revenuePartner.is_silent;

        if (!expSilent && revSilent) {
          // Condition 1: Active paid cost, Silent received revenue
          activeMembers.forEach(am => { balances[am.id] += revenue * activeWeight(am); });
          balances[revenuePartner.id] -= revenue;
        } else if (expSilent && revSilent) {
          // Condition 2: Silent paid cost, Silent received revenue
          activeMembers.forEach(am => { balances[am.id] += profit * activeWeight(am); });
          balances[revenuePartner.id] -= profit;
        } else if (!expSilent && !revSilent) {
          // Condition 3: Both active — no external settlement needed
        } else if (expSilent && !revSilent) {
          // Condition 4: Silent paid cost, Active received revenue
          activeMembers.forEach(am => { balances[am.id] -= cost * activeWeight(am); });
          balances[expensePartner.id] += cost;
        }
      } else if (expensePartner && !revenuePartner) {
        // Conditions 5/6: Someone paid cost, nobody received revenue
        const expenseVal = cost > 0 ? cost : amount;
        members.forEach(m => {
          const share = expenseVal * (Number(m.ownership_percentage || 0) / 100);
          if (m.id === expensePartner.id) {
            balances[m.id] += expenseVal - share;
          } else {
            balances[m.id] -= share;
          }
        });
      } else if (!expensePartner && revenuePartner) {
        if (revenuePartner.is_silent) {
          activeMembers.forEach(am => { balances[am.id] += revenue * activeWeight(am); });
          balances[revenuePartner.id] -= revenue;
        } else {
          activeMembers.forEach(am => { balances[am.id] += revenue * activeWeight(am); });
        }
      }
    } else if (t.type === 'expense') {
      const payerId = t.expense_borne_by || t.partner_id;
      const payer = payerId ? members.find(m => m.id === payerId) : null;

      if (payer) {
        members.forEach(m => {
          const share = amount * (Number(m.ownership_percentage || 0) / 100);
          if (m.id === payer.id) {
            balances[m.id] += amount - share;
          } else {
            balances[m.id] -= share;
          }
        });
      }
    }
  });

  return balances;
}

describe('Chitragupta Settlement Conditions (Anil Active, Bujji Silent, 50/50 split)', () => {
  const members = [
    { id: 'anil', member_name: 'Anil', is_silent: false, ownership_percentage: 50 },
    { id: 'bujji', member_name: 'Bujji', is_silent: true, ownership_percentage: 50 }
  ];

  it('Condition 1: Active pays cost, Silent receives revenue', () => {
    const txns = [
      {
        type: 'income',
        amount: 1000,
        revenue_amount: 1000,
        cost_amount: 200,
        expense_borne_by: 'anil',
        amount_received_by: 'bujji'
      }
    ];
    const res = calculateBalances(members, txns);
    expect(res.anil).toBe(1000);
    expect(res.bujji).toBe(-1000);
  });

  it('Condition 2: Silent pays cost, Silent receives revenue', () => {
    const txns = [
      {
        type: 'income',
        amount: 1000,
        revenue_amount: 1000,
        cost_amount: 200,
        expense_borne_by: 'bujji',
        amount_received_by: 'bujji'
      }
    ];
    const res = calculateBalances(members, txns);
    expect(res.anil).toBe(800); // profit = 1000 - 200 = 800
    expect(res.bujji).toBe(-800);
  });

  it('Condition 3: Active pays cost, Active receives revenue', () => {
    const txns = [
      {
        type: 'income',
        amount: 1000,
        revenue_amount: 1000,
        cost_amount: 200,
        expense_borne_by: 'anil',
        amount_received_by: 'anil'
      }
    ];
    const res = calculateBalances(members, txns);
    expect(res.anil).toBe(0);
    expect(res.bujji).toBe(0);
  });

  it('Condition 4: Silent pays cost, Active receives revenue', () => {
    const txns = [
      {
        type: 'income',
        amount: 1000,
        revenue_amount: 1000,
        cost_amount: 200,
        expense_borne_by: 'bujji',
        amount_received_by: 'anil'
      }
    ];
    const res = calculateBalances(members, txns);
    expect(res.anil).toBe(-200);
    expect(res.bujji).toBe(200);
  });

  it('Condition 5: Active pays cost, No revenue (via Income txn)', () => {
    const txns = [
      {
        type: 'income',
        amount: 0,
        revenue_amount: 0,
        cost_amount: 300,
        expense_borne_by: 'anil',
        amount_received_by: null
      }
    ];
    const res = calculateBalances(members, txns);
    expect(res.anil).toBe(150);
    expect(res.bujji).toBe(-150);
  });

  it('Condition 6: Silent pays cost, No revenue (via Income txn)', () => {
    const txns = [
      {
        type: 'income',
        amount: 0,
        revenue_amount: 0,
        cost_amount: 400,
        expense_borne_by: 'bujji',
        amount_received_by: null
      }
    ];
    const res = calculateBalances(members, txns);
    expect(res.anil).toBe(-200);
    expect(res.bujji).toBe(200);
  });

  it('Standalone Expense: Active paid', () => {
    const txns = [
      {
        type: 'expense',
        amount: 100,
        expense_borne_by: 'anil'
      }
    ];
    const res = calculateBalances(members, txns);
    expect(res.anil).toBe(50);
    expect(res.bujji).toBe(-50);
  });

  it('Standalone Expense: Silent paid', () => {
    const txns = [
      {
        type: 'expense',
        amount: 200,
        expense_borne_by: 'bujji'
      }
    ];
    const res = calculateBalances(members, txns);
    expect(res.anil).toBe(-100);
    expect(res.bujji).toBe(100);
  });
});
