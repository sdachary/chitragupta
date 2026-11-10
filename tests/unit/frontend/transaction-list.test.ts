import { buildTransactionItem, buildTransactionList } from '../../../src/builders/transaction-list';

const baseTxn = {
  id: 'txn-1',
  type: 'income',
  description: 'Test income',
  amount: 1000,
  revenue_amount: 1000,
  cost_amount: 200,
  partner: { member_name: 'Asha' },
  service: { name: 'Consulting' },
  customer_name: 'Client Corp',
  hsn_sac_code: '998313',
  gst_rate: 18,
  needs_refinement: false,
  status: 'settled',
  created_at: '2025-01-15T10:00:00Z',
};

const formatMoney = (amt: number) => `₹${amt.toLocaleString('en-IN')}`;
const getTxnIcon = (type: string) => type === 'income' ? 'trending_up' : 'trending_down';

const options = {
  canManage: true,
  gstEnabled: true,
  formatMoney,
  getTxnIcon,
};

function findByClass(node: HTMLElement, className: string): HTMLElement | null {
  if (node.classList.contains(className)) return node;
  for (const child of node.children) {
    const found = findByClass(child as HTMLElement, className);
    if (found) return found;
  }
  return null;
}

describe('transaction-list builders', () => {
  it('builds income item with GST badges', () => {
    const item = buildTransactionItem(baseTxn, options);
    expect(item.tagName).toBe('DIV');
    expect(item.className).toContain('txn-item');
    expect(item.dataset.id).toBe('txn-1');
    // Income icon
    const icon = findByClass(item, 'txn-icon');
    expect(icon).not.toBeNull();
    expect(icon!.querySelector('.material-icons-round')?.textContent).toBe('trending_up');
    // Details with service tag, GST badge, customer tag
    const details = findByClass(item, 'txn-details');
    const h4 = details?.querySelector('h4');
    expect(h4?.textContent).toContain('Consulting');
    expect(h4?.textContent).toContain('GST');
    expect(h4?.textContent).toContain('Client Corp');
    // Partner name
    const partner = findByClass(item, 'txn-partner');
    expect(partner?.textContent).toBe('Asha');
    // Amount (net = 1000 - 200 = 800)
    const amount = findByClass(item, 'txn-amount');
    expect(amount?.textContent).toContain('800');
    // Actions present
    const actions = findByClass(item, 'txn-actions');
    expect(actions).not.toBeNull();
    const btns = actions!.querySelectorAll('button');
    expect(btns.length).toBe(5); // quick-settle, einvoice, ewaybill, edit, delete
  });

  it('builds expense item with expense class', () => {
    const expenseTxn = { ...baseTxn, type: 'expense', amount: 500, revenue_amount: undefined, cost_amount: undefined };
    const item = buildTransactionItem(expenseTxn, options);
    const icon = findByClass(item, 'txn-icon');
    expect(icon?.className).toContain('expense');
    const amount = findByClass(item, 'txn-amount');
    expect(amount?.className).toContain('expense');
  });

  it('shows NEEDS REFINEMENT badge when flagged', () => {
    const flaggedTxn = { ...baseTxn, needs_refinement: true };
    const item = buildTransactionItem(flaggedTxn, options);
    const details = findByClass(item, 'txn-details');
    const h4 = details?.querySelector('h4');
    expect(h4?.textContent).toContain('NEEDS REFINEMENT');
  });

  it('shows PENDING badge when status pending', () => {
    const pendingTxn = { ...baseTxn, status: 'pending' };
    const item = buildTransactionItem(pendingTxn, options);
    const details = findByClass(item, 'txn-details');
    const h4 = details?.querySelector('h4');
    expect(h4?.textContent).toContain('PENDING');
  });

  it('omits e-invoice/e-way buttons when not B2B/GST', () => {
    const simpleTxn = { ...baseTxn, customer_name: undefined, hsn_sac_code: undefined };
    const simpleOptions = { ...options, gstEnabled: false };
    const item = buildTransactionItem(simpleTxn, simpleOptions);
    const actions = findByClass(item, 'txn-actions');
    const btns = actions!.querySelectorAll('button');
    expect(btns.length).toBe(3); // quick-settle, edit, delete only
  });

  it('buildTransactionList returns empty state when no transactions', () => {
    const items = buildTransactionList([], options);
    expect(items).toHaveLength(1);
    expect(items[0].className).toBe('empty-state');
    expect(items[0].textContent).toBe('No transactions yet.');
  });

  it('buildTransactionList returns array of items', () => {
    const items = buildTransactionList([baseTxn, { ...baseTxn, id: 'txn-2' }], options);
    expect(items).toHaveLength(2);
    expect(items[0].dataset.id).toBe('txn-1');
    expect(items[1].dataset.id).toBe('txn-2');
  });
});