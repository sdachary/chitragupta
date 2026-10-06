import { api } from '../../api';
import { auth } from '../../auth';
import { state, type PaginatedResponse, type Transaction } from '../../state';
import { showToast, setLoading } from '../../ui-utils';
import { errMsg } from '../../utils';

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
    const res = await api.get<PaginatedResponse>(`/v1/organizations/${organizationId}/transactions?${params}`);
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
    const res = await api.get<{ transactions?: Transaction[] }>(`/v1/organizations/${organizationId}/transactions?pageSize=10000`);
    state.transactions = res.transactions || [];
  } catch (err) {
    console.error('Failed to load all transactions', err);
  }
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
  } catch (error) {
    showToast(errMsg(error) || 'Failed to delete transaction', 'error');
  } finally {
    setLoading(false);
  }
}