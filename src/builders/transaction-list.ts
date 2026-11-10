// Pure DOM builder for transaction list items — no side effects, no globals.
// All data flows in; DOM nodes flow out. Unit-testable with JSDOM.
import { el, type ElChild } from '../ui-utils';

export interface TransactionPartner {
  member_name?: string;
}

export interface TransactionService {
  name?: string;
}

export interface TransactionInput {
  id: string;
  type: string;
  description: string;
  amount: number;
  revenue_amount?: number;
  cost_amount?: number;
  partner?: TransactionPartner;
  service?: TransactionService;
  customer_name?: string;
  hsn_sac_code?: string;
  gst_rate?: number;
  needs_refinement?: boolean;
  status?: string;
  created_at: string;
}

export interface TransactionListOptions {
  canManage: boolean;
  gstEnabled: boolean;
  formatMoney: (amount: number) => string;
  getTxnIcon: (type: string) => string;
}

/** Build a single transaction item element. */
export function buildTransactionItem(
  txn: TransactionInput,
  options: TransactionListOptions,
): ElChild {
  const { canManage, gstEnabled, formatMoney, getTxnIcon } = options;

  const partnerName = txn.partner?.member_name || 'Shop';
  const isB2b = gstEnabled && txn.hsn_sac_code && txn.gst_rate && txn.customer_name;
  const refinementClass = txn.needs_refinement ? 'needs-refinement' : '';
  const revenueAmt = txn.revenue_amount || txn.amount;
  const costAmt = txn.cost_amount || 0;
  const netAmount = txn.type === 'income' ? Number(revenueAmt) - Number(costAmt) : (txn.type === 'expense' ? -txn.amount : txn.amount);

  const isLoss = txn.type === 'income' && (txn.revenue_amount || txn.cost_amount) && netAmount < 0;
  const displayClass = (isLoss || txn.type === 'expense') ? 'expense' : txn.type;
  const displayAmount = Math.abs(netAmount);

  const h4Children: ElChild[] = [txn.description];
  if (txn.service?.name) {
    h4Children.push(el('span', { className: 'txn-service-tag', text: txn.service.name }));
  }
  if (gstEnabled && txn.hsn_sac_code) {
    h4Children.push(el('span', { className: 'txn-service-tag gst-badge-small', text: 'GST' }));
  }
  if (txn.customer_name) {
    h4Children.push(el('span', { className: 'txn-service-tag', style: 'background:var(--glow-info);border-color:var(--info);color:var(--info);', text: txn.customer_name }));
  }
  if (txn.needs_refinement) {
    h4Children.push(el('span', { className: 'gst-badge', style: 'font-size:0.6rem;margin-left:4px;background:var(--glow-warning);border-color:var(--warning);color:var(--warning);', text: 'NEEDS REFINEMENT' }));
  }
  if (txn.status === 'pending') {
    h4Children.push(el('span', { className: 'gst-badge', style: 'font-size:0.6rem;margin-left:4px;background:var(--glow-error);border-color:var(--error);color:var(--error);', text: 'PENDING' }));
  }

  const actions: ElChild[] = [];
  if (canManage) {
    const actionNodes: ElChild[] = [
      el('button', { className: 'icon-btn quick-settle-btn', type: 'button', 'aria-label': 'Quick Settle Share', title: 'Quick Settle Share', 'data-id': txn.id },
        el('span', { className: 'material-icons-round', text: 'handshake' })
      ),
    ];

    if (isB2b) {
      actionNodes.push(el('button', { className: 'icon-btn einvoice-btn', type: 'button', 'aria-label': 'Generate E-Invoice', title: 'Generate E-Invoice', 'data-id': txn.id },
        el('span', { className: 'material-icons-round', text: 'receipt' })
      ));
    }

    if (gstEnabled && txn.hsn_sac_code) {
      actionNodes.push(el('button', { className: 'icon-btn ewaybill-btn', type: 'button', 'aria-label': 'Generate E-Way Bill', title: 'Generate E-Way Bill', 'data-id': txn.id },
        el('span', { className: 'material-icons-round', text: 'local_shipping' })
      ));
    }

    actionNodes.push(
      el('button', { className: 'icon-btn edit-txn-btn', type: 'button', 'aria-label': `Edit ${txn.description}`, title: 'Edit', 'data-id': txn.id },
        el('span', { className: 'material-icons-round', text: 'edit' })
      ),
      el('button', { className: 'icon-btn delete-txn-btn', type: 'button', 'aria-label': `Delete ${txn.description}`, title: 'Delete', 'data-id': txn.id },
        el('span', { className: 'material-icons-round', text: 'delete' })
      )
    );

    actions.push(el('div', { className: 'txn-actions' }, ...actionNodes));
  }

  return el('div', { className: `txn-item ${refinementClass}`, 'data-id': txn.id },
    el('div', { className: `txn-icon ${displayClass}` },
      el('span', { className: 'material-icons-round', text: getTxnIcon(txn.type) })
    ),
    el('div', { className: 'txn-details' },
      el('h4', null, ...h4Children),
      el('p', { text: new Date(txn.created_at).toLocaleDateString('en-IN') })
    ),
    el('div', { className: 'txn-partner', text: partnerName }),
    el('div', { className: `txn-amount ${displayClass}`, text: formatMoney(displayAmount) }),
    ...actions
  );
}

/** Build the full transaction list (array of items or empty state). */
export function buildTransactionList(
  txns: TransactionInput[],
  options: TransactionListOptions,
): ElChild[] {
  return txns.length > 0
    ? txns.map(t => buildTransactionItem(t, options))
    : [el('div', { className: 'empty-state', text: 'No transactions yet.' })];
}