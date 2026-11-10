// assert: business-settlement balances are hand-computed paise figures — if one
// fails, a money path moved; do not "fix" it by loosening the assertion.
// Hand ledger for A 60% / B 40% (both non-silent):
//   income 1000 (revenue 1000, cost 200, expense A, received B): A+600, B+400-1000
//   expense 200 borne by A: A += 200-120, B += -80
//   investment 500 by A: A += 500
//   withdrawal 100 by B: B -= 100
//   settlement 50 partner A / received B: A += 50, B -= 50
//   → A = 1230, B = -830 ; income 1000, expense 200, netProfit 800
import { describe, it, expect } from '@jest/globals';
const { computeBusinessSettlements } = await import('../../../public/modules/utils/business-settlements.js');

const members = [
  { id: 'a', member_name: 'Asha', ownership_percentage: 60 },
  { id: 'b', member_name: 'Bhanu', ownership_percentage: 40 },
];

const txns = [
  { type: 'income', amount: 1000, revenue_amount: 1000, cost_amount: 200, expense_borne_by: 'a', amount_received_by: 'b' },
  { type: 'expense', amount: 200, expense_borne_by: 'a' },
  { type: 'investment', amount: 500, partner_id: 'a' },
  { type: 'withdrawal', amount: 100, partner_id: 'b' },
  { type: 'settlement', amount: 50, partner_id: 'a', amount_received_by: 'b' },
];

describe('computeBusinessSettlements', () => {
  const r = computeBusinessSettlements(members, txns);

  it('totals income/expense/netProfit', () => {
    expect(r.income).toBe(1000);
    expect(r.expense).toBe(200);
    expect(r.netProfit).toBe(800);
  });

  it('balances are paise-exact across income/expense/investment/withdrawal/settlement', () => {
    expect(r.balances.a).toBeCloseTo(1230, 2);
    expect(r.balances.b).toBeCloseTo(-830, 2);
  });

  it('conservation: sum(balances) = income - expense - businessRetained, so (income - expense - sumBalances) is what business retains', () => {
    const sumBal = Object.values(r.balances).reduce((x, y) => x + y, 0);
    const businessRetained = r.income - r.expense - sumBal;
    // In this test: income=1000, expense=200, sumBal=400 → business retains 400
    expect(businessRetained).toBeCloseTo(400, 2);
  });

  it('returns zeros + empty balances when every member is silent', () => {
    const allSilent = members.map(m => ({ ...m, is_silent: true }));
    expect(computeBusinessSettlements(allSilent, txns)).toEqual({ income: 0, expense: 0, netProfit: 0, balances: {} });
  });

  it('documents the divergence: income received by a non-silent partner alone is a no-op', () => {
    const out = computeBusinessSettlements(members, [
      { type: 'income', amount: 1000, revenue_amount: 1000, cost_amount: 200, amount_received_by: 'b' },
    ]);
    expect(out.income).toBe(1000);
    expect(out.balances).toEqual({ a: 0, b: 0 });
  });

  it('excludes silent members from the active weight normalisation', () => {
    const withSilent = [
      { id: 'a', ownership_percentage: 50 },
      { id: 'b', ownership_percentage: 30 },
      { id: 'c', ownership_percentage: 20, is_silent: true },
    ];
    // income with revenue received by the silent member c → split over active a/b only
    const out = computeBusinessSettlements(withSilent, [
      { type: 'income', amount: 800, revenue_amount: 800, cost_amount: 0, amount_received_by: 'c' },
    ]);
    // active weights renormalise 50:30 → a 5/8, b 3/8 of 800 = 500/300; c -= 800
    expect(out.balances.a).toBeCloseTo(500, 2);
    expect(out.balances.b).toBeCloseTo(300, 2);
    expect(out.balances.c).toBeCloseTo(-800, 2);
  });
});
