// Force module mode - must be first statement
export const __testModule = true;

// Use dynamic import to avoid vitest globals double-import issue
const { buildOperationalSettlementCard, buildProfitWithdrawalLedgerCard, buildSettlementBalanceCards } = await import('../../../src/builders/settlement-balances');

const members = [
  { id: 'a', member_name: 'Asha', ownership_percentage: 60 },
  { id: 'b', member_name: 'Bhanu', ownership_percentage: 40 },
];

const input = {
  members,
  combinedBalances: { a: 1230, b: -830 },
  operationalBalances: { a: 210, b: -110 },
  expectedExpenseShare: { a: 240, b: 160 },
  expensesPaid: { a: 400, b: 50 },
  profitBalances: { a: 360, b: 40 },
  profitShares: { a: 600, b: 400 },
  withdrawals: { a: 0, b: 200 },
  p2pSettlements: [
    { from: 'b', to: 'a', amount: 210, fromName: 'Bhanu', toName: 'Asha' },
  ],
};

const formatMoney = (amt: number) => `₹${amt.toLocaleString('en-IN')}`;

function findByText(node: HTMLElement, text: string): HTMLElement | null {
  if (node.textContent?.includes(text)) return node;
  for (const child of node.children) {
    const found = findByText(child as HTMLElement, text);
    if (found) return found;
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function findAllByText(node: HTMLElement, text: string): HTMLElement[] {
  const results: HTMLElement[] = [];
  if (node.textContent?.includes(text)) results.push(node);
  for (const child of node.children) {
    results.push(...findAllByText(child as HTMLElement, text));
  }
  return results;
}

describe('settlement-balances builders', () => {
  it('builds operational card with creditor/debtor balance cards', () => {
    const card = buildOperationalSettlementCard(input, formatMoney);
    expect(card.tagName).toBe('DIV');
    expect(card.id).toBe('operational-settlement-card');
    // Check Asha's card shows creditor
    const ashaCard = findByText(card, 'Asha');
    expect(ashaCard).not.toBeNull();
    expect(ashaCard?.textContent).toContain('₹1,230');
    expect(findByText(ashaCard!, 'Net Creditor')).not.toBeNull();
    // Check Bhanu's card shows debtor (amount is -830)
    const bhanuCard = findByText(card, 'Bhanu');
    expect(bhanuCard).not.toBeNull();
    expect(bhanuCard?.textContent).toContain('₹-830'); // negative amount shown with minus
    expect(findByText(bhanuCard!, 'Net Debtor')).not.toBeNull();
  });

  it('builds P2P settlement items when present', () => {
    const card = buildOperationalSettlementCard(input, formatMoney);
    const p2pSection = findByText(card, 'Peer-to-Peer');
    expect(p2pSection).not.toBeNull();
    expect(p2pSection?.textContent).toContain('Bhanu');
    expect(p2pSection?.textContent).toContain('Asha');
    expect(p2pSection?.textContent).toContain('₹210');
    expect(p2pSection?.textContent).toContain('Record Settle Up');
  });

  it('builds empty P2P message when no settlements', () => {
    const emptyInput = { ...input, p2pSettlements: [] };
    const card = buildOperationalSettlementCard(emptyInput, formatMoney);
    const p2pSection = findByText(card, 'Peer-to-Peer');
    const emptyMsg = findByText(p2pSection!, 'No peer-to-peer transfers');
    expect(emptyMsg).not.toBeNull();
  });

  it('builds profit withdrawal ledger card', () => {
    const card = buildProfitWithdrawalLedgerCard(input, formatMoney);
    expect(card.tagName).toBe('DIV');
    expect(card.id).toBe('profit-withdrawal-ledger-card');
    // Asha: business owes 360
    const asha = findByText(card, 'Asha');
    expect(asha).not.toBeNull();
    expect(findByText(asha!, 'Business Owes Partner')).not.toBeNull();
    expect(asha?.textContent).toContain('₹360');
    // Bhanu: business owes 40 (positive balance)
    const bhanu = findByText(card, 'Bhanu');
    expect(bhanu).not.toBeNull();
    expect(findByText(bhanu!, 'Business Owes Partner')).not.toBeNull();
    expect(bhanu?.textContent).toContain('₹40');
  });

  it('buildSettlementBalanceCards returns both cards', () => {
    const [op, ledger] = buildSettlementBalanceCards(input, formatMoney);
    expect(op.id).toBe('operational-settlement-card');
    expect(ledger.id).toBe('profit-withdrawal-ledger-card');
  });
});