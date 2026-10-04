// Settlement arithmetic.
//
// What this file covers, precisely: distributeAmount() — the paise-exact
// distribution that _worker.js, approvals/routes.js and business/handlers/reports.js
// all import from utils/settle.js.
//
// What it does NOT cover, and previously pretended to: the six-condition branch
// around it. That logic is written inline in each of those three callers and they
// deliberately diverge (reports.js skips non-silent revenue distribution, per
// TASKS.md), so there is no single shipped function to import. The previous version
// of this file re-implemented the whole thing locally and tested the copy — a green
// suite over 130 lines of code that exists nowhere else. It would have stayed green
// through any refactor of the real engines.
//
// The conditions are kept below as an executable specification, clearly labelled.
// That is worth having — it is the clearest written statement of the business rule
// anywhere in the repo — but it is documentation, not coverage. See TASKS.md for the
// product decision needed before the three callers can be unified and this becomes a
// real test.
import { describe, it, expect } from '@jest/globals';
import { distributeAmount } from '../../../public/modules/utils/settle.js';

describe('distributeAmount — the shared function all three engines call', () => {
  const members = [
    { id: 'anil', ownership_percentage: 50 },
    { id: 'bujji', ownership_percentage: 50 },
  ];

  it('splits a rupee amount by ownership percentage', () => {
    const out = distributeAmount(1000, members, m => Number(m.ownership_percentage || 0));
    expect(out.anil).toBe(500);
    expect(out.bujji).toBe(500);
  });

  it('gives the last member the remainder, so the split always sums exactly', () => {
    // 100 paise across 3 equal members cannot divide evenly. If each share were
    // rounded independently the total would drift by a paisa per transaction, and a
    // partnership ledger that does not sum is a partnership ledger nobody trusts.
    const three = [
      { id: 'a', ownership_percentage: 33.33 },
      { id: 'b', ownership_percentage: 33.33 },
      { id: 'c', ownership_percentage: 33.34 },
    ];
    const out = distributeAmount(100, three, m => Number(m.ownership_percentage || 0));
    expect(out.a + out.b + out.c).toBe(100);
    expect(out.c).toBe(33.34);
  });

  it('keeps paise exact across many small splits', () => {
    // The failure this guards: 0.1 + 0.2 !== 0.3 in float arithmetic. Over a
    // quarter of settlements that is a visible, unexplained gap in a partner's
    // statement.
    let total = 0;
    for (let i = 0; i < 100; i += 1) {
      const out = distributeAmount(0.1, members, m => Number(m.ownership_percentage || 0));
      total += out.anil + out.bujji;
    }
    expect(total).toBeCloseTo(10, 10);
  });

  it('handles weights that do not sum to 100 by normalising them', () => {
    // Silent partners hold ownership but do not participate, so the active subset's
    // percentages rarely sum to 100. 30/70 must still split the whole amount.
    const out = distributeAmount(999, members, () => 30);
    expect(out.anil + out.bujji).toBe(999);
    expect(out.anil).toBe(out.bujji);
  });

  it('treats zero weights as an even split rather than dividing by zero', () => {
    const out = distributeAmount(300, members, () => 0);
    expect(out.anil).toBe(150);
    expect(out.bujji).toBe(150);
  });

  it('gives a single member everything', () => {
    const out = distributeAmount(750, [{ id: 'solo', ownership_percentage: 100 }], m => Number(m.ownership_percentage || 0));
    expect(out.solo).toBe(750);
  });
});

// ---------------------------------------------------------------------------
// SPECIFICATION ONLY — this does not exercise shipped code.
// See the note at the top of this file.
// ---------------------------------------------------------------------------

/**
 * A local model of the six-condition settlement rule, kept as the clearest written
 * statement of it. It is NOT the shipped implementation and importing a copy of it
 * is what made this file misleading before. Nothing here should be "fixed" to match
 * code without a product decision — TASKS.md is where that belongs.
 */
function specBalances(members, txns) {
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
describe('SPECIFICATION — the six settlement conditions (not shipped code)', () => {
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
    const res = specBalances(members, txns);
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
    const res = specBalances(members, txns);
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
    const res = specBalances(members, txns);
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
    const res = specBalances(members, txns);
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
    const res = specBalances(members, txns);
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
    const res = specBalances(members, txns);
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
    const res = specBalances(members, txns);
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
    const res = specBalances(members, txns);
    expect(res.anil).toBe(-100);
    expect(res.bujji).toBe(100);
  });
});
