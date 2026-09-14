import { api } from '../api';
import { auth } from '../auth';
import { state, type Transaction, type PaginatedResponse } from '../state';
import { formatMoney } from '../utils';
import { el, type ElChild, showToast, setLoading, openModal, closeModal, showPromptDialog } from '../ui-utils';
import { openQuickSettleModal } from './partners';

export function isAuthorizedToManageTransactions(): boolean {
  return auth.hasPermission('canManageTransactions');
}

export async function fetchTransactionsPage(page?: number) {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  const p = page || state.pagination.currentPage;
  const params = new URLSearchParams();
  params.set('page', String(p));
  params.set('pageSize', String(state.pagination.pageSize));
  if (state.filters.search) params.set('search', state.filters.search);
  if (state.filters.type && state.filters.type !== 'all') params.set('type', state.filters.type);
  if (state.filters.partner && state.filters.partner !== 'all') params.set('partner', state.filters.partner);
  if (state.filters.dateFrom) params.set('dateFrom', state.filters.dateFrom);
  if (state.filters.dateTo) params.set('dateTo', state.filters.dateTo);
  try {
    setLoading(true);
    const res: PaginatedResponse = await api.get(`/v1/organizations/${organizationId}/transactions?${params}`);
    state.paginatedData = res;
    state.pagination.currentPage = res.page || p;
    
    // Also keep state.transactions updated with the current page for easier access
    // if a full fetch hasn't been done yet.
    if (state.transactions.length === 0) {
      state.transactions = res.transactions;
    }
  } catch {
    showToast('Failed to load transactions', 'error');
  } finally {
    setLoading(false);
  }
}

export async function loadAllTransactions() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  try {
    const res = await api.get(`/v1/organizations/${organizationId}/transactions?pageSize=10000`);
    state.transactions = res.transactions || [];
  } catch (err) {
    console.error('Failed to load all transactions', err);
  }
}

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

export async function generateEInvoice(txnId: string) {
  const orgId = localStorage.getItem('organizationId');
  try {
    const result: any = await api.post(`/v1/organizations/${orgId}/transactions/${txnId}/e-invoice`);
    if (result.irn) {
      showToast('E-Invoice generated: ' + result.irn);
      loadAllTransactions();
    }
  } catch (e: any) {
    showToast('E-Invoice failed: ' + (e.message || 'Unknown error'));
  }
}

export async function generateEWayBill(txnId: string) {
  const result = await showPromptDialog({
    title: 'Generate E-Way Bill',
    fields: [
      { label: 'Vehicle Number', name: 'vehicle_number', required: true, placeholder: 'e.g. HR55AB1234' },
      { label: 'Transporter Name', name: 'transporter_name', placeholder: 'Optional' }
    ]
  });
  if (!result) return;

  const orgId = localStorage.getItem('organizationId');
  try {
    const res: any = await api.post(`/v1/organizations/${orgId}/transactions/${txnId}/e-waybill`, {
      vehicle_number: result.vehicle_number,
      transporter_name: result.transporter_name || undefined
    });
    if (res.ewaybill_number) {
      showToast('E-Way Bill generated: ' + res.ewaybill_number);
    }
  } catch (e: any) {
    showToast('E-Way Bill failed: ' + (e.message || 'Unknown error'));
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

export async function deleteTransaction(txnId: string) {
  try {
    setLoading(true);
    const organizationId = localStorage.getItem('organizationId');
    await api.delete(`/v1/organizations/${organizationId}/transactions/${txnId}`);
    
    await fetchTransactionsPage(state.pagination.currentPage);
    document.dispatchEvent(new CustomEvent('transaction-updated'));
    
    showToast('Transaction deleted', 'info', {
      label: 'Undo',
      timeout: 6000,
      onClick: async () => {
        try {
          await api.patch(`/v1/organizations/${organizationId}/transactions/${txnId}/restore`, {});
          await fetchTransactionsPage(state.pagination.currentPage);
          document.dispatchEvent(new CustomEvent('transaction-updated'));
          showToast('Transaction restored', 'success');
        } catch { showToast('Failed to restore', 'error'); }
      }
    });
  } catch (error: any) {
    showToast(error.message || 'Failed to delete transaction', 'error');
  } finally {
    setLoading(false);
  }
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

  form.dataset.editId = txnId;
  
  // Fill basic fields — null-safe so missing elements never crash
  const typeRadio = form.querySelector(`[name="editTxnType"][value="${txn.type}"]`) as HTMLInputElement | null;
  if (typeRadio) typeRadio.checked = true;
  const amountEl = form.querySelector('#editTxnAmount') as HTMLInputElement | null;
  if (amountEl) amountEl.value = txn.amount.toString();
  // Parse description for qty/unit price if present
  let qty = '1';
  let unitPrice = '0';
  let unit = '';
  let useQty = false;
  let cleanDesc = txn.description || '';

  const qtyMatch = cleanDesc.match(/\s*\((\d+)(?:\s+(\w+))?\s*x\s*([\d.]+)\)$/);
  if (qtyMatch) {
    useQty = true;
    qty = qtyMatch[1];
    unit = qtyMatch[2] || '';
    unitPrice = qtyMatch[3];
    cleanDesc = cleanDesc.replace(/\s*\(\d+(?:\s+\w+)?\s*x\s*[\d.]+\)$/, '');
  }

  const descEl = form.querySelector('#editTxnDesc') as HTMLInputElement | null;
  if (descEl) descEl.value = cleanDesc;

  const useQtyEl = form.querySelector('#editTxnUseQty') as HTMLInputElement | null;
  if (useQtyEl) {
    useQtyEl.checked = useQty;
    // Dispatch change event to toggle the Qty row display
    setTimeout(() => {
      useQtyEl.dispatchEvent(new Event('change', { bubbles: true }));
    }, 0);
  }
  const qtyEl = form.querySelector('#editTxnQty') as HTMLInputElement | null;
  if (qtyEl) qtyEl.value = qty;
  const unitPriceEl = form.querySelector('#editTxnUnitPrice') as HTMLInputElement | null;
  if (unitPriceEl) unitPriceEl.value = unitPrice;
  const unitDisplayEl = form.querySelector('#editTxnUnitDisplay') as HTMLInputElement | null;
  if (unitDisplayEl) unitDisplayEl.value = unit;

  const partnerEl = form.querySelector('#editTxnPartner') as HTMLSelectElement | null;
  if (partnerEl) partnerEl.value = txn.partner_id || '';
  const serviceEl = form.querySelector('#editTxnService') as HTMLSelectElement | null;
  if (serviceEl) serviceEl.value = txn.service_id || '';
  const dateEl = form.querySelector('#editTxnDate') as HTMLInputElement | null;
  if (dateEl) dateEl.value = new Date(txn.created_at).toISOString().split('T')[0];

  // Populate enhanced / dynamic fields universally or based on transaction details
  const custEl = form.querySelector('#editTxnCustomerName') as HTMLInputElement | null;
  if (custEl) custEl.value = txn.customer_name || '';

  const statusEl = form.querySelector('#editTxnStatus') as HTMLSelectElement | null;
  if (statusEl) statusEl.value = txn.status || 'settled';

  const borneEl = form.querySelector('#editTxnExpenseBorneBy') as HTMLSelectElement | null;
  if (borneEl) borneEl.value = txn.expense_borne_by || '';

  if (txn.type === 'income') {
    const revEl = form.querySelector('#editTxnRevenue') as HTMLInputElement | null;
    if (revEl) revEl.value = txn.revenue_amount?.toString() || '';
    const costEl = form.querySelector('#editTxnCost') as HTMLInputElement | null;
    if (costEl) costEl.value = txn.cost_amount?.toString() || '';
    const recvEl = form.querySelector('#editTxnAmountReceivedBy') as HTMLSelectElement | null;
    if (recvEl) recvEl.value = txn.amount_received_by || '';
    const profitEl = form.querySelector('#editTxnProfitDisplay') as HTMLInputElement | null;
    if (profitEl) {
      const rev = txn.revenue_amount || 0;
      const cost = txn.cost_amount || 0;
      profitEl.value = (rev - cost).toFixed(2);
    }
  }

  // GST fields
  if (txn.hsn_sac_code) {
    const hsnEl = form.querySelector('#editTxnHsnSac') as HTMLInputElement | null;
    if (hsnEl) hsnEl.value = txn.hsn_sac_code;
    const gstEl = form.querySelector('#editTxnGstRate') as HTMLInputElement | null;
    if (gstEl) gstEl.value = txn.gst_rate?.toString() || '';
  }

  // Trigger change events to update UI visibility
  form.querySelectorAll('input[name="editTxnType"]').forEach(radio => {
    if ((radio as HTMLInputElement).checked) {
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });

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

export function exportTransactionsCSV() {
  const filtered = state.transactions.filter(t => {
    if (state.filters.type !== 'all' && t.type !== state.filters.type) return false;
    if (state.filters.partner !== 'all' && t.partner_id !== state.filters.partner) return false;
    if (state.filters.dateFrom && new Date(t.created_at) < new Date(state.filters.dateFrom)) return false;
    if (state.filters.dateTo && new Date(t.created_at) > new Date(state.filters.dateTo + 'T23:59:59')) return false;
    if (state.filters.search) {
      const s = state.filters.search.toLowerCase();
      if (!t.description.toLowerCase().includes(s) && !t.partner?.member_name?.toLowerCase().includes(s) && !t.service?.name?.toLowerCase().includes(s)) return false;
    }
    return true;
  });
  if (filtered.length === 0) {
    showToast('No transactions to export', 'error');
    return;
  }

  const headers = ['Date', 'Type', 'Description', 'Amount', 'Partner', 'Service', 'Customer Name', 'Revenue', 'Cost', 'Expense Borne By', 'Amount Received By', 'HSN/SAC', 'GST Rate', 'CGST', 'SGST', 'IGST'];
  const rows = filtered.map(t => [
    new Date(t.created_at).toLocaleDateString('en-IN'),
    t.type,
    t.description,
    t.amount,
    t.partner?.member_name || 'Shop',
    t.service?.name || '-',
    t.customer_name || '-',
    t.revenue_amount || '-',
    t.cost_amount || '-',
    t.expense_borne_by || '-',
    t.amount_received_by || '-',
    t.hsn_sac_code || '-',
    t.gst_rate ? `${t.gst_rate}%` : '-',
    t.cgst_amount || '-',
    t.sgst_amount || '-',
    t.igst_amount || '-',
  ]);

  const csv = [headers, ...rows].map(r => r.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `transactions_${new Date().toISOString().split('T')[0]}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Transactions exported successfully', 'success');
}

export function exportTransactionsXLS() {
  const filtered = state.transactions.filter(t => {
    if (state.filters.type !== 'all' && t.type !== state.filters.type) return false;
    if (state.filters.partner !== 'all' && t.partner_id !== state.filters.partner) return false;
    if (state.filters.dateFrom && new Date(t.created_at) < new Date(state.filters.dateFrom)) return false;
    if (state.filters.dateTo && new Date(t.created_at) > new Date(state.filters.dateTo + 'T23:59:59')) return false;
    if (state.filters.search) {
      const s = state.filters.search.toLowerCase();
      if (!t.description.toLowerCase().includes(s) && !t.partner?.member_name?.toLowerCase().includes(s) && !t.service?.name?.toLowerCase().includes(s)) return false;
    }
    return true;
  });
  if (filtered.length === 0) {
    showToast('No transactions to export', 'error');
    return;
  }

  const headers = ['Date', 'Type', 'Description', 'Amount', 'Partner', 'Service', 'Customer Name', 'Revenue', 'Cost', 'Expense Borne By', 'Amount Received By', 'HSN/SAC', 'GST Rate', 'CGST', 'SGST', 'IGST'];
  const rows = filtered.map(t => [
    new Date(t.created_at).toLocaleDateString('en-IN'),
    t.type,
    t.description,
    t.amount,
    t.partner?.member_name || 'Shop',
    t.service?.name || '-',
    t.customer_name || '-',
    t.revenue_amount || '-',
    t.cost_amount || '-',
    t.expense_borne_by || '-',
    t.amount_received_by || '-',
    t.hsn_sac_code || '-',
    t.gst_rate ? `${t.gst_rate}%` : '-',
    t.cgst_amount || '-',
    t.sgst_amount || '-',
    t.igst_amount || '-',
  ]);

  let html = '<table><thead><tr>';
  headers.forEach(h => { html += `<th>${h}</th>`; });
  html += '</tr></thead><tbody>';
  rows.forEach(r => {
    html += '<tr>';
    r.forEach(c => { html += `<td>${c}</td>`; });
    html += '</tr>';
  });
  html += '</tbody></table>';

  const blob = new Blob([html], { type: 'application/vnd.ms-excel' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `transactions_${new Date().toISOString().split('T')[0]}.xls`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Transactions exported successfully', 'success');
}

export function initTransactionForms() {
  let isSubmittingCreate = false;
  let isSubmittingEdit = false;

  document.getElementById('form-transaction')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmittingCreate) return;
    isSubmittingCreate = true;
    const form = e.target as HTMLFormElement;
    const submitBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    try {
      setLoading(true);
      const type = form.querySelector('input[name="txnType"]:checked') as HTMLInputElement;
      const amount = document.getElementById('txnAmount') as HTMLInputElement;
      const desc = document.getElementById('txnDesc') as HTMLInputElement;
      const partnerId = document.getElementById('txnPartner') as HTMLSelectElement;
      const serviceId = document.getElementById('txnService') as HTMLSelectElement;
      const txnDate = (document.getElementById('txnDate') as HTMLInputElement)?.value;
      
      const hsnSac = (document.getElementById('txnHsnSac') as HTMLInputElement)?.value;
      const gstRate = Number((document.getElementById('txnGstRate') as HTMLInputElement)?.value);
      const cgst = Number((document.getElementById('txnCgst') as HTMLInputElement)?.value);
      const sgst = Number((document.getElementById('txnSgst') as HTMLInputElement)?.value);
      const igst = Number((document.getElementById('txnIgst') as HTMLInputElement)?.value);

      const organizationId = localStorage.getItem('organizationId');
      
      if (type.value === 'income') {
        const revenue = Number((document.getElementById('txnRevenue') as HTMLInputElement)?.value || 0);
        const cost = Number((document.getElementById('txnCost') as HTMLInputElement)?.value || 0);
        if (revenue === 0 && cost === 0) {
          throw new Error('Please enter Revenue or Cost');
        }

        const customerName = (document.getElementById('txnCustomerName') as HTMLInputElement)?.value || '';
        const expenseBorneBy = (document.getElementById('txnExpenseBorneBy') as HTMLSelectElement)?.value || '';
        const amountReceivedBy = (document.getElementById('txnAmountReceivedBy') as HTMLSelectElement)?.value || '';

        const effectiveAmount = revenue || cost;
        const needsRefinement = (revenue === 0 && cost > 0) || (revenue > 0 && amountReceivedBy === 'pending');

        const useQty = (document.getElementById('txnUseQty') as HTMLInputElement)?.checked;
        const qty = (document.getElementById('txnQty') as HTMLInputElement)?.value;
        const unitPrice = (document.getElementById('txnUnitPrice') as HTMLInputElement)?.value;
        const unitDisplay = (document.getElementById('txnUnitDisplay') as HTMLInputElement)?.value;
        
        let finalDesc = desc.value || '';
        if (useQty && qty && unitPrice) {
          finalDesc += ` (${qty}${unitDisplay ? ' ' + unitDisplay : ''} x ${unitPrice})`;
        }

        const payload: any = {
          type: 'income',
          revenue_amount: revenue,
          cost_amount: cost,
          customer_name: customerName || null,
          expense_borne_by: expenseBorneBy || null,
          amount_received_by: amountReceivedBy || null,
          amount: effectiveAmount,
          description: finalDesc,
          partner_id: partnerId.value === 'shop' || partnerId.value === 'both' || !partnerId.value ? null : partnerId.value,
          service_id: serviceId.value || null,
          needs_refinement: needsRefinement,
          created_at: txnDate ? new Date(txnDate).toISOString() : new Date().toISOString(),
          status: (document.getElementById('txnStatus') as HTMLSelectElement).value as 'settled' | 'pending',
          ...(state.gstEnabled && { hsn_sac_code: hsnSac, gst_rate: gstRate, cgst_amount: cgst, sgst_amount: sgst, igst_amount: igst })
        };

        const res = await api.post(`/v1/organizations/${organizationId}/transactions`, payload);
        if (res.skipped) {
          showToast('No transaction created (zero values).', 'info');
        } else {
          showToast(needsRefinement ? 'Transaction saved — highlighted for refinement' : 'Transaction saved', needsRefinement ? 'info' : 'success');
        }
      } else {
        if (!amount.value || Number(amount.value) <= 0) {
          throw new Error('Please enter a valid amount');
        }

        const useQty = (document.getElementById('txnUseQty') as HTMLInputElement)?.checked;
        const qty = (document.getElementById('txnQty') as HTMLInputElement)?.value;
        const unitPrice = (document.getElementById('txnUnitPrice') as HTMLInputElement)?.value;
        const unitDisplay = (document.getElementById('txnUnitDisplay') as HTMLInputElement)?.value;
        
        let finalDesc = desc.value || '';
        if (useQty && qty && unitPrice) {
          finalDesc += ` (${qty}${unitDisplay ? ' ' + unitDisplay : ''} x ${unitPrice})`;
        }

        const customerName = (document.getElementById('txnCustomerName') as HTMLInputElement)?.value;
        const status = (document.getElementById('txnStatus') as HTMLSelectElement)?.value as 'settled' | 'pending' | undefined;

        await api.post(`/v1/organizations/${organizationId}/transactions`, {
          type: type.value,
          amount: Number(amount.value),
          description: finalDesc,
          partner_id: partnerId.value === 'shop' || partnerId.value === 'both' || !partnerId.value ? null : partnerId.value,
          service_id: serviceId.value || null,
          created_at: txnDate ? new Date(txnDate).toISOString() : new Date().toISOString(),
          customer_name: customerName || null,
          status: status,
          ...(state.gstEnabled && { hsn_sac_code: hsnSac, gst_rate: gstRate, cgst_amount: cgst, sgst_amount: sgst, igst_amount: igst })
        });
        showToast('Transaction saved', 'success');
      }

      await fetchTransactionsPage(state.pagination.currentPage);
      document.dispatchEvent(new CustomEvent('transaction-updated'));
      
      closeModal(form.closest('.modal-overlay') as HTMLElement);
      form.reset();
      const newDateInput = document.getElementById('txnDate') as HTMLInputElement | null;
      if (newDateInput) {
        newDateInput.value = new Date().toISOString().split('T')[0];
      }
    } catch (error: any) {
      showToast('Save failed: ' + (error.message || error), 'error');
    } finally {
      isSubmittingCreate = false;
      if (submitBtn) submitBtn.disabled = false;
      setLoading(false);
      // Re-fire change event on checked type radio so form UI is correct for next use
      const checkedType = document.querySelector<HTMLInputElement>('input[name="txnType"]:checked');
      if (checkedType) checkedType.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });

  document.getElementById('form-edit-transaction')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmittingEdit) return;
    isSubmittingEdit = true;
    const form = e.target as HTMLFormElement;
    const submitBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    try {
      setLoading(true);
      const txnId = form.dataset.editId;
      if (!txnId) throw new Error('Transaction ID not found');

      const type = form.querySelector('input[name="editTxnType"]:checked') as HTMLInputElement;
      const amount = document.getElementById('editTxnAmount') as HTMLInputElement;
      const desc = document.getElementById('editTxnDesc') as HTMLInputElement;
      const partnerId = document.getElementById('editTxnPartner') as HTMLSelectElement;
      const serviceId = document.getElementById('editTxnService') as HTMLSelectElement;
      const txnDate = (document.getElementById('editTxnDate') as HTMLInputElement)?.value;
      
      const hsnSac = (document.getElementById('editTxnHsnSac') as HTMLInputElement)?.value;
      const gstRate = Number((document.getElementById('editTxnGstRate') as HTMLInputElement)?.value);
      const cgst = Number((document.getElementById('editTxnCgst') as HTMLInputElement)?.value);
      const sgst = Number((document.getElementById('editTxnSgst') as HTMLInputElement)?.value);
      const igst = Number((document.getElementById('editTxnIgst') as HTMLInputElement)?.value);

      const organizationId = localStorage.getItem('organizationId');

      const payload: any = {
        type: type.value,
        ...(Number(amount.value) > 0 && { amount: Number(amount.value) }),
        partner_id: partnerId.value === 'shop' || partnerId.value === 'both' || !partnerId.value ? null : partnerId.value,
        service_id: serviceId.value || null,
        created_at: txnDate ? new Date(txnDate).toISOString() : new Date().toISOString(),
        ...(state.gstEnabled && { hsn_sac_code: hsnSac, gst_rate: gstRate, cgst_amount: cgst, sgst_amount: sgst, igst_amount: igst })
      };

      const useQty = (document.getElementById('editTxnUseQty') as HTMLInputElement)?.checked;
      let finalDesc = desc.value;
      if (useQty) {
        const qty = (document.getElementById('editTxnQty') as HTMLInputElement)?.value || '1';
        const unitPrice = (document.getElementById('editTxnUnitPrice') as HTMLInputElement)?.value || '0';
        const unit = (document.getElementById('editTxnUnitDisplay') as HTMLInputElement)?.value || '';
        const unitSuffix = unit ? ` ${unit}` : '';
        const baseDesc = finalDesc.replace(/\s*\(\d+(?:\s+\w+)?\s*x\s*[\d.]+\)$/, '');
        finalDesc = `${baseDesc} (${qty}${unitSuffix} x ${unitPrice})`;
      }
      payload.description = finalDesc;

      if (type.value === 'income') {
        payload.customer_name = (document.getElementById('editTxnCustomerName') as HTMLInputElement).value || null;
        payload.revenue_amount = Number((document.getElementById('editTxnRevenue') as HTMLInputElement).value || 0);
        payload.cost_amount = Number((document.getElementById('editTxnCost') as HTMLInputElement).value || 0);
        payload.amount_received_by = (document.getElementById('editTxnAmountReceivedBy') as HTMLSelectElement).value || null;
        payload.expense_borne_by = (document.getElementById('editTxnExpenseBorneBy') as HTMLSelectElement).value || null;
        payload.status = (document.getElementById('editTxnStatus') as HTMLSelectElement).value || 'settled';
        payload.amount = payload.revenue_amount || payload.cost_amount;
        payload.needs_refinement = (payload.revenue_amount === 0 && payload.cost_amount > 0) || (payload.revenue_amount > 0 && payload.amount_received_by === 'pending');
      } else {
        payload.customer_name = (document.getElementById('editTxnCustomerName') as HTMLInputElement).value || null;
        payload.expense_borne_by = (document.getElementById('editTxnExpenseBorneBy') as HTMLSelectElement).value || null;
        payload.status = (document.getElementById('editTxnStatus') as HTMLSelectElement).value || 'settled';
      }

      await api.patch(`/v1/organizations/${organizationId}/transactions/${txnId}`, payload);
      showToast('Transaction updated', 'success');
      
      await fetchTransactionsPage(state.pagination.currentPage);
      document.dispatchEvent(new CustomEvent('transaction-updated'));

      closeModal(form.closest('.modal-overlay') as HTMLElement);
      form.reset();
    } catch (error: any) {
      showToast('Update failed: ' + (error.message || error), 'error');
    } finally {
      isSubmittingEdit = false;
      if (submitBtn) submitBtn.disabled = false;
      setLoading(false);
    }
  });

  // Toggle Service selection based on transaction type
  document.querySelectorAll('input[name="txnType"], input[name="editTxnType"]').forEach(radio => {
    radio.addEventListener('change', (e) => {
      const type = (e.target as HTMLInputElement).value;
      const name = (e.target as HTMLInputElement).name;
      const isEdit = name === 'editTxnType';
      
      const incomeDetails = document.getElementById(isEdit ? 'edit-income-details' : 'income-details');
      if (incomeDetails) {
        incomeDetails.style.display = type === 'income' ? 'grid' : 'none';
      }

      const enhancedFields = document.getElementById(isEdit ? 'edit-enhanced-income-fields' : 'enhanced-income-fields');
      const showEnhanced = type === 'income';
      if (enhancedFields) {
        enhancedFields.style.display = showEnhanced ? 'grid' : 'none';
      }

      // Hide "Expense Borne By" and "Amount Received By" fields for single-user organizations
      const isSingleUser = state.members.length <= 1;
      const borneGroup = document.getElementById(isEdit ? 'editTxnExpenseBorneBy' : 'txnExpenseBorneBy')?.closest('.form-group') as HTMLElement | null;
      const recvGroup = document.getElementById(isEdit ? 'editTxnAmountReceivedBy' : 'txnAmountReceivedBy')?.closest('.form-group') as HTMLElement | null;
      if (borneGroup) {
        borneGroup.style.display = (showEnhanced && !isSingleUser) ? 'block' : 'none';
      }
      if (recvGroup) {
        recvGroup.style.display = (showEnhanced && !isSingleUser) ? 'block' : 'none';
      }

      // Hide/show dynamic standard amount & who row
      const amountWhoRow = document.getElementById(isEdit ? 'edit-amount-who-row' : 'amount-who-row') as HTMLElement | null;
      if (amountWhoRow) {
        amountWhoRow.style.display = showEnhanced ? 'none' : 'grid';
      }

      // Inside standard row, hide "Who?" select for single-user organizations
      const partnerSelect = document.getElementById(isEdit ? 'editTxnPartner' : 'txnPartner') as HTMLSelectElement | null;
      const partnerGroup = partnerSelect?.closest('.form-group') as HTMLElement | null;
      if (partnerGroup) {
        partnerGroup.style.display = isSingleUser ? 'none' : 'block';
      }

      const amountInput = document.getElementById(isEdit ? 'editTxnAmount' : 'txnAmount') as HTMLInputElement;
      if (amountInput) {
        amountInput.required = !showEnhanced;
      }
    });
  });

  // Sync initial form state for pre-checked income radio
  const checkedRadio = document.querySelector<HTMLInputElement>('input[name="txnType"]:checked');
  if (checkedRadio) {
    checkedRadio.dispatchEvent(new Event('change'));
  }
  const checkedEditRadio = document.querySelector<HTMLInputElement>('input[name="editTxnType"]:checked');
  if (checkedEditRadio) {
    checkedEditRadio.dispatchEvent(new Event('change'));
  }

  // Quantity calculation logic
  const qtyInputs = [
    { qty: 'txnQty', price: 'txnUnitPrice', amount: 'txnAmount', use: 'txnUseQty', row: 'txnQtyRow' },
    { qty: 'editTxnQty', price: 'editTxnUnitPrice', amount: 'editTxnAmount', use: 'editTxnUseQty', row: 'editTxnQtyRow' }
  ];

  qtyInputs.forEach(group => {
    const qty = document.getElementById(group.qty) as HTMLInputElement;
    const price = document.getElementById(group.price) as HTMLInputElement;
    const amount = document.getElementById(group.amount) as HTMLInputElement;
    const use = document.getElementById(group.use) as HTMLInputElement;

    const calc = () => {
      if (use?.checked && qty?.value && price?.value) {
        const total = parseFloat(qty.value) * parseFloat(price.value);
        if (amount) amount.value = total.toFixed(2);
      }
    };

    qty?.addEventListener('input', calc);
    price?.addEventListener('input', calc);
    use?.addEventListener('change', () => {
      const parent = document.getElementById(group.row);
      if (parent) parent.style.display = use.checked ? 'grid' : 'none';
      if (amount) amount.readOnly = use.checked;
      calc();
    });
  });

  // Dynamic profit calculation
  const calcProfit = (isEdit: boolean) => {
    const revInput = document.getElementById(isEdit ? 'editTxnRevenue' : 'txnRevenue') as HTMLInputElement | null;
    const costInput = document.getElementById(isEdit ? 'editTxnCost' : 'txnCost') as HTMLInputElement | null;
    const profitInput = document.getElementById(isEdit ? 'editTxnProfitDisplay' : 'txnProfitDisplay') as HTMLInputElement | null;
    if (revInput && costInput && profitInput) {
      const profit = parseFloat(revInput.value || '0') - parseFloat(costInput.value || '0');
      profitInput.value = profit.toFixed(2);
    }
  };

  document.getElementById('txnRevenue')?.addEventListener('input', () => calcProfit(false));
  document.getElementById('txnCost')?.addEventListener('input', () => calcProfit(false));
  document.getElementById('editTxnRevenue')?.addEventListener('input', () => calcProfit(true));
  document.getElementById('editTxnCost')?.addEventListener('input', () => calcProfit(true));
}

export async function downloadInvoice(txnId: string) {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  try {
    setLoading(true);
    const res: any = await api.get(`/v1/organizations/${organizationId}/invoices/${txnId}/json`);
    const txn = res.transaction;
    const orgName = res.organization?.name || 'Business';
    const gstConfig = res.gst_config || {};

    const [{ default: jsPDF }, autotableModule] = await Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ]);
    void autotableModule; // side-effect: registers autoTable on jsPDF.prototype

    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();

    doc.setFontSize(18);
    doc.text('TAX INVOICE', pageWidth / 2, 20, { align: 'center' });

    doc.setFontSize(10);
    doc.text(orgName, 14, 32);
    if (gstConfig.gstin) doc.text(`GSTIN: ${gstConfig.gstin}`, 14, 38);
    if (gstConfig.address) doc.text(gstConfig.address, 14, 44);

    const rightX = pageWidth - 14;
    doc.text(`Invoice #: ${res.invoice_number || `INV-${txnId.substring(0, 8)}`}`, rightX, 32, { align: 'right' });
    doc.text(`Date: ${new Date(txn.created_at).toLocaleDateString('en-IN')}`, rightX, 38, { align: 'right' });

    doc.setDrawColor(200);
    doc.line(14, 50, pageWidth - 14, 50);

    const hsnCode = txn.hsn_sac_code || '-';
    const gstRate = txn.gst_rate || 0;
    const taxable = Number(txn.amount);
    const cgst = Number(txn.cgst_amount || 0);
    const sgst = Number(txn.sgst_amount || 0);
    const igst = Number(txn.igst_amount || 0);
    const totalTax = cgst + sgst + igst;

    (doc as any).autoTable({
      startY: 55,
      head: [['#', 'Description', 'HSN/SAC', 'Taxable Amount', 'GST Rate', 'CGST', 'SGST', 'Total']],
      body: [[
        '1',
        txn.description || txn.service?.name || 'Service',
        hsnCode,
        `₹${taxable.toFixed(2)}`,
        `${gstRate}%`,
        `₹${cgst.toFixed(2)}`,
        `₹${sgst.toFixed(2)}`,
        `₹${(taxable + totalTax).toFixed(2)}`
      ]],
      theme: 'grid',
      headStyles: { fillColor: [41, 41, 41], textColor: [255, 255, 255], fontSize: 9 },
      bodyStyles: { fontSize: 9 },
      margin: { left: 14, right: 14 },
      tableWidth: 'auto',
    });

    const finalY = (doc as any).lastAutoTable.finalY + 10;
    doc.setFontSize(11);
    doc.text(`Total Taxable Value: ₹${taxable.toFixed(2)}`, pageWidth - 14, finalY, { align: 'right' });
    doc.text(`CGST: ₹${cgst.toFixed(2)}`, pageWidth - 14, finalY + 6, { align: 'right' });
    doc.text(`SGST: ₹${sgst.toFixed(2)}`, pageWidth - 14, finalY + 12, { align: 'right' });

    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(`Grand Total: ₹${(taxable + totalTax).toFixed(2)}`, pageWidth - 14, finalY + 22, { align: 'right' });

    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.text(
      gstRate === 0 ? 'Nil Rated' : `Amount in words: Rupees ${numberToWords(taxable + totalTax)} only`,
      14, finalY + 30
    );

    doc.save(`invoice-${txnId.substring(0, 8)}.pdf`);
    showToast('Invoice downloaded', 'success');
  } catch (err: any) {
    showToast(err.message || 'Failed to generate invoice', 'error');
  } finally {
    setLoading(false);
  }
}

function numberToWords(n: number): string {
  if (n === 0) return 'Zero';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const convertBelow1000 = (num: number): string => {
    if (num === 0) return '';
    if (num < 20) return ones[num];
    if (num < 100) return `${tens[Math.floor(num / 10)]} ${ones[num % 10]}`.trim();
    const h = Math.floor(num / 100);
    const r = num % 100;
    return `${ones[h]} Hundred ${convertBelow1000(r)}`.trim();
  };
  const lakh = Math.floor(n / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const hundred = Math.floor((n % 1000));
  let result = '';
  if (lakh) result += `${convertBelow1000(lakh)} Lakh `;
  if (thousand) result += `${convertBelow1000(thousand)} Thousand `;
  if (hundred) result += convertBelow1000(hundred);
  return result.trim();
}

export function initTransactionListeners() {
  initTransactionForms();
  
  const dateInput = document.getElementById('txnDate') as HTMLInputElement | null;
  if (dateInput) {
    dateInput.value = new Date().toISOString().split('T')[0];
  }
  
  document.getElementById('new-txn-btn')?.addEventListener('click', () => {
    const form = document.getElementById('form-transaction') as HTMLFormElement;
    if (form) {
      form.reset();
      // Re-fire change event to sync visible fields with default type (income)
      const defaultRadio = form.querySelector('input[name="txnType"]:checked') as HTMLInputElement;
      if (defaultRadio) {
        defaultRadio.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    const modal = document.getElementById('modal-transaction');
    if (modal) modal.classList.add('active');
    
    const dateInput = document.getElementById('txnDate') as HTMLInputElement | null;
    if (dateInput) {
      dateInput.value = new Date().toISOString().split('T')[0];
    }
  });
  
  document.getElementById('export-csv-btn')?.addEventListener('click', () => {
    exportTransactionsCSV();
  });

  document.getElementById('export-xls-btn')?.addEventListener('click', () => {
    exportTransactionsXLS();
  });

  document.getElementById('txn-filter-search')?.addEventListener('input', (e) => {
    state.filters.search = (e.target as HTMLInputElement).value;
    fetchTransactionsPage(1);
  });

  document.getElementById('txn-filter-type')?.addEventListener('change', (e) => {
    state.filters.type = (e.target as HTMLSelectElement).value;
    fetchTransactionsPage(1);
  });

  document.getElementById('txn-filter-partner')?.addEventListener('change', (e) => {
    state.filters.partner = (e.target as HTMLSelectElement).value;
    fetchTransactionsPage(1);
  });

  document.getElementById('txn-filter-from')?.addEventListener('change', (e) => {
    state.filters.dateFrom = (e.target as HTMLInputElement).value;
    fetchTransactionsPage(1);
  });

  document.getElementById('txn-filter-to')?.addEventListener('change', (e) => {
    state.filters.dateTo = (e.target as HTMLInputElement).value;
    fetchTransactionsPage(1);
  });


}
