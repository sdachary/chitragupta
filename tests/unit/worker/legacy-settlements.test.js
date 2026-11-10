// assert: p2p settlements must net to the operational balance — if one fails, a
// compliance figure moved; do not "fix" it by loosening the assertion.
// Hand-computed ledger for A 60% / B 40%:
//   income 1000 (cost 0, received by A)  → profit +600/+400
//   expense 400 (borne by A)             → profit −240/−160 → 360/240; A paid 400
//   withdrawal 200 (by B)                → B profit balance down
//   settlement 50 (partner_id A = A's balance +50, received_by B = −50)
//   totalExpense 400 → expected share 240/160
//   operational: A = 400−240+50 = +210 (creditor), B = 0−160−50 = −210 (debtor)
//   p2p: B pays A 210.
import { describe, it, expect } from '@jest/globals';
const { computeLegacySettlements } = await import('../../../public/modules/utils/legacy-settlements.js');

const members = [
  { id: 'a', member_name: 'Asha', ownership_percentage: 60 },
  { id: 'b', member_name: 'Bhanu', ownership_percentage: 40 },
];

const txns = [
  { type: 'income', amount: 1000, revenue_amount: 1000, cost_amount: 0, amount_received_by: 'a' },
  { type: 'expense', amount: 400, expense_borne_by: 'a' },
  { type: 'withdrawal', amount: 200, partner_id: 'b' },
  { type: 'settlement', amount: 50, partner_id: 'a', amount_received_by: 'b' },
];

describe('computeLegacySettlements', () => {
  const r = computeLegacySettlements(members, txns);

  it('splits income profit then deducts expense share (60/40)', () => {
    expect(r.profitShares.a).toBeCloseTo(600 - 240, 2); // 360
    expect(r.profitShares.b).toBeCloseTo(400 - 160, 2); // 240
  });

  it('tracks totals paise-exact', () => {
    expect(r.income).toBe(1000);
    expect(r.expense).toBe(400);
    expect(r.netProfit).toBe(600);
  });

  it('tracks withdrawals and profit balances', () => {
    expect(r.withdrawals.b).toBe(200);
    expect(r.withdrawals.a).toBe(0);
    expect(r.profitBalances.a).toBeCloseTo(360, 2);
    expect(r.profitBalances.b).toBeCloseTo(40, 2);
  });

  it('expected expense share is totalExpense × ownership', () => {
    expect(r.expectedExpenseShare.a).toBeCloseTo(240, 2);
    expect(r.expectedExpenseShare.b).toBeCloseTo(160, 2);
  });

  it('operational balances include paid-share and settlement adjustments', () => {
    // legacy semantics: partner_id on a settlement txn CREDITS that partner
    expect(r.operationalBalances.a).toBeCloseTo(210, 2);
    expect(r.operationalBalances.b).toBeCloseTo(-210, 2);
  });

  it('p2p settlements exactly clear operational balances (debtor pays creditor)', () => {
    expect(r.p2pSettlements).toHaveLength(1);
    expect(r.p2pSettlements[0].amount).toBeCloseTo(210, 2);
    expect(r.p2pSettlements[0].from).toBe('b');
    expect(r.p2pSettlements[0].to).toBe('a');
  });
});
