import { state, type Transaction } from '../../state';
import { formatMoney } from '../../utils';
import { el, type ElChild, showToast, openModal } from '../../ui-utils';
import { openQuickSettleModal } from '../partners';
import { generateEInvoice, generateEWayBill } from './generation';
import { deleteTransaction, fetchTransactionsPage, isAuthorizedToManageTransactions } from './data';
import { populateEditTransactionForm, triggerEditFormTypeChange } from '../../builders/edit-transaction-form';

export function renderTransactions(containerId: string = 'all-transactions', paginationId: string = 'transactions-pagination') {
  const container = document.getElementById(containerId);
  const paginationContainer = document.getElementById(paginationId);
  if (container) {
    renderTransactionList(state.paginatedData.transactions, container);
    if (paginationContainer) {
      renderPagination(state.paginatedData.total, paginationContainer);
    }
  }
}

export function renderTransactionList(txns: Transaction[], container: HTMLElement) {
  const canManage = isAuthorizedToManageTransactions();

  const items = txns.map(t => {
    const partnerName = t.partner?.member_name || 'Shop';
    const isB2b = state.gstEnabled && t.hsn_sac_code && t.gst_rate && t.customer_name;
    const refinementClass = t.needs_refinement ? 'needs-refinement' : '';
    const revenueAmt = t.revenue_amount || t.amount;
    const costAmt = t.cost_amount || 0;
    const netAmount = t.type === 'income' ? Number(revenueAmt) - Number(costAmt) : (t.type === 'expense' ? -t.amount : t.amount);

    const isLoss = t.type === 'income' && (t.revenue_amount || t.cost_amount) && netAmount < 0;
    const displayClass = (isLoss || t.type === 'expense') ? 'expense' : t.type;
    const displayAmount = Math.abs(netAmount);

    const h4Children: ElChild[] = [t.description];
    if (t.service?.name) {
      h4Children.push(el('span', { className: 'txn-service-tag', text: t.service.name }));
    }
    if (state.gstEnabled && t.hsn_sac_code) {
      h4Children.push(el('span', { className: 'txn-service-tag gst-badge-small', text: 'GST' }));
    }
    if (t.customer_name) {
      h4Children.push(el('span', { className: 'txn-service-tag', style: 'background:var(--glow-info);border-color:var(--info);color:var(--info);', text: t.customer_name }));
    }
    if (t.needs_refinement) {
      h4Children.push(el('span', { className: 'gst-badge', style: 'font-size:0.6rem;margin-left:4px;background:var(--glow-warning);border-color:var(--warning);color:var(--warning);', text: 'NEEDS REFINEMENT' }));
    }
    if (t.status === 'pending') {
      h4Children.push(el('span', { className: 'gst-badge', style: 'font-size:0.6rem;margin-left:4px;background:var(--glow-error);border-color:var(--error);color:var(--error);', text: 'PENDING' }));
    }

    const actions: ElChild[] = [];
    if (canManage) {
      actions.push(el('div', { className: 'txn-actions' },
        el('button', { className: 'icon-btn quick-settle-btn', type: 'button', 'aria-label': 'Quick Settle Share', title: 'Quick Settle Share' },
          el('span', { className: 'material-icons-round', text: 'handshake' })
        ),
        isB2b ? el('button', { className: 'icon-btn einvoice-btn', type: 'button', 'aria-label': 'Generate E-Invoice', title: 'Generate E-Invoice', 'data-id': t.id },
          el('span', { className: 'material-icons-round', text: 'receipt' })
        ) : null,
        state.gstEnabled && t.hsn_sac_code ? el('button', { className: 'icon-btn ewaybill-btn', type: 'button', 'aria-label': 'Generate E-Way Bill', title: 'Generate E-Way Bill', 'data-id': t.id },
          el('span', { className: 'material-icons-round', text: 'local_shipping' })
        ) : null,
        el('button', { className: 'icon-btn edit-txn-btn', type: 'button', 'aria-label': `Edit ${t.description}`, title: 'Edit' },
          el('span', { className: 'material-icons-round', text: 'edit' })
        ),
        el('button', { className: 'icon-btn delete-txn-btn', type: 'button', 'aria-label': `Delete ${t.description}`, title: 'Delete' },
          el('span', { className: 'material-icons-round', text: 'delete' })
        )
      ));
    }

    return el('div', { className: `txn-item ${refinementClass}`, 'data-id': t.id },
      el('div', { className: `txn-icon ${displayClass}` },
        el('span', { className: 'material-icons-round', text: getTxnIcon(t.type) })
      ),
      el('div', { className: 'txn-details' },
        el('h4', null, ...h4Children),
        el('p', { text: new Date(t.created_at).toLocaleDateString('en-IN') })
      ),
      el('div', { className: 'txn-partner', text: partnerName }),
      el('div', { className: `txn-amount ${displayClass}`, text: formatMoney(displayAmount) }),
      ...actions
    );
  });

  container.replaceChildren(items.length ? items : [el('div', { className: 'empty-state', text: 'No transactions yet.' })]);

  // Click handler for details
  container.querySelectorAll('.txn-item').forEach(item => {
    item.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.txn-actions')) return;
      const id = (item as HTMLElement).dataset.id;
      if (id) {
        document.dispatchEvent(new CustomEvent('open-transaction-details', { detail: { id } }));
      }
    });
  });

  if (canManage) {
    container.querySelectorAll('.quick-settle-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = (e.currentTarget as HTMLElement).closest('.txn-item')?.getAttribute('data-id');
        if (id) openQuickSettleModal(id);
      });
    });

    container.querySelectorAll('.edit-txn-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = (e.currentTarget as HTMLElement).closest('.txn-item')?.getAttribute('data-id');
        if (id) openEditTransactionModal(id);
      });
    });

    container.querySelectorAll('.delete-txn-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = (e.currentTarget as HTMLElement).closest('.txn-item')?.getAttribute('data-id');
        if (id && confirm('Are you sure you want to delete this transaction?')) {
          deleteTransaction(id);
        }
      });
    });

    container.querySelectorAll('.einvoice-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = (e.currentTarget as HTMLElement).dataset.id;
        if (id) generateEInvoice(id);
      });
    });

    container.querySelectorAll('.ewaybill-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = (e.currentTarget as HTMLElement).dataset.id;
        if (id) generateEWayBill(id);
      });
    });
  }
}

export function renderPagination(totalItems: number, container: HTMLElement) {
  const totalPages = Math.ceil(totalItems / state.pagination.pageSize);
  if (totalPages <= 1) {
    container.replaceChildren();
    return;
  }

  const nodes: ElChild[] = [
    el('button', { className: 'page-btn prev', type: 'button', 'aria-label': 'Previous page', disabled: state.pagination.currentPage === 1 || undefined },
      el('span', { className: 'material-icons-round', text: 'chevron_left' })
    )
  ];

  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || (i >= state.pagination.currentPage - 1 && i <= state.pagination.currentPage + 1)) {
      nodes.push(
        el('button', { className: `page-btn ${state.pagination.currentPage === i ? 'active' : ''}`, type: 'button', 'data-page': i, 'aria-label': `Page ${i}`, 'aria-current': state.pagination.currentPage === i ? 'page' : undefined, text: String(i) })
      );
    } else if (i === state.pagination.currentPage - 2 || i === state.pagination.currentPage + 2) {
      nodes.push(el('span', { className: 'page-ellipsis', text: '...' }));
    }
  }

  nodes.push(
    el('button', { className: 'page-btn next', type: 'button', 'aria-label': 'Next page', disabled: state.pagination.currentPage === totalPages || undefined },
      el('span', { className: 'material-icons-round', text: 'chevron_right' })
    ),
    el('div', { className: 'page-info', text: `Page ${state.pagination.currentPage} of ${totalPages}` })
  );

  container.replaceChildren(...nodes);

  // Add event listeners
  container.querySelectorAll('.page-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (btn.classList.contains('prev')) {
        await fetchTransactionsPage(state.pagination.currentPage - 1);
      } else if (btn.classList.contains('next')) {
        await fetchTransactionsPage(state.pagination.currentPage + 1);
      } else {
        const page = (btn as HTMLElement).dataset.page;
        if (page) await fetchTransactionsPage(Number(page));
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
      document.dispatchEvent(new CustomEvent('transactions-page-changed'));
    });
  });
}

export function openEditTransactionModal(txnId: string) {
  const txn = state.paginatedData.transactions.find(t => t.id === txnId) || state.transactions.find(t => t.id === txnId);
  if (!txn) {
    showToast('Transaction not found in current view', 'error');
    return;
  }

  // Settlement transactions are system-generated and cannot be edited
  if (txn.type === 'settlement') {
    showToast('Settlement transactions cannot be edited', 'info');
    return;
  }

  const form = document.getElementById('form-edit-transaction') as HTMLFormElement;
  if (!form) return;

  populateEditTransactionForm(txn, form);
  triggerEditFormTypeChange(form);

  openModal('modal-edit-transaction');
}

export function getTxnIcon(type: string) {
  switch (type) {
    case 'income': return 'trending_up';
    case 'expense': return 'trending_down';
    case 'investment': return 'account_balance';
    case 'withdrawal': return 'payments';
    case 'settlement': return 'handshake';
    default: return 'receipt_long';
  }
}