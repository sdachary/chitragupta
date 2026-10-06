import { api } from '../../api';
import { showToast, setLoading, openModal, closeModal } from '../../ui-utils';
import { errMsg } from '../../utils';
import { initSettlementFlow } from '../partners';
import { loadAuditLogs } from './audit';
import { loadBudgets } from './budgets';
import { initRecurringForm } from './recurring';

export function initMiscListeners() {
  // Defer settlement flow init until partners are loaded so the single-owner guard works
  document.addEventListener('partners-updated', () => initSettlementFlow(), { once: true });
  
  // Audit filters
  document.getElementById('audit-filter-action')?.addEventListener('change', () => loadAuditLogs());
  document.getElementById('audit-filter-entity')?.addEventListener('change', () => loadAuditLogs());
  document.getElementById('audit-filter-btn')?.addEventListener('click', () => loadAuditLogs());

  // Budget
  document.getElementById('add-budget-btn')?.addEventListener('click', () => {
    (document.getElementById('budget-modal-title') as HTMLElement).textContent = 'New Budget';
    (document.getElementById('form-budget') as HTMLFormElement).reset();
    delete (document.getElementById('form-budget') as HTMLFormElement).dataset.editId;
    openModal('modal-budget');
  });

  document.getElementById('form-budget')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const organizationId = localStorage.getItem('organizationId');
    const editId = form.dataset.editId;

    const data = {
      name: (document.getElementById('budgetName') as HTMLInputElement).value,
      category: (document.getElementById('budgetCategory') as HTMLSelectElement).value,
      budget_type: (document.getElementById('budgetType') as HTMLSelectElement).value,
      limit_amount: Number((document.getElementById('budgetLimit') as HTMLInputElement).value),
      alert_thresholds: (document.getElementById('budgetThresholds') as HTMLInputElement).value.split(',').map(v => Number(v.trim())).filter(v => !isNaN(v)),
      start_date: (document.getElementById('budgetStartDate') as HTMLInputElement).value || null,
      end_date: (document.getElementById('budgetEndDate') as HTMLInputElement).value || null,
    };

    try {
      setLoading(true);
      if (editId) {
        await api.put(`/v1/organizations/${organizationId}/budgets/${editId}`, data);
        showToast('Budget updated', 'success');
      } else {
        await api.post(`/v1/organizations/${organizationId}/budgets`, data);
        showToast('Budget created', 'success');
      }
      closeModal(document.getElementById('modal-budget') as HTMLElement);
      loadBudgets();
    } catch (err) {
      showToast(errMsg(err) || 'Failed to save budget', 'error');
    } finally {
      setLoading(false);
    }
  });

  document.getElementById('budgetType')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    const dateRange = document.getElementById('budget-date-range');
    if (dateRange) dateRange.style.display = val === 'custom' ? 'flex' : 'none';
  });

  // Recurring
  initRecurringForm();

  document.getElementById('add-recurring-btn')?.addEventListener('click', () => {
    const form = document.getElementById('form-recurring') as HTMLFormElement;
    form.reset();
    delete form.dataset.editId;
    (document.getElementById('recurring-modal-title') as HTMLElement).textContent = 'New Recurring Transaction';
    (document.getElementById('recurring-start') as HTMLInputElement).value = new Date().toISOString().split('T')[0];
    (document.getElementById('recurring-amount') as HTMLInputElement).value = '';
    document.getElementById('recurring-day-of-month-group')!.style.display = 'flex';
    document.getElementById('recurring-day-of-week-group')!.style.display = 'none';
    openModal('modal-recurring');
  });
}

export { loadAuditLogs, renderAuditLogs, renderAuditPagination } from './audit';
export { loadBudgets, renderBudgets, openEditBudgetModal, loadBudgetAlerts, type Budget } from './budgets';
export { loadRecurringTransactions, openEditRecurringModal } from './recurring';
export { loadApprovalRequests } from './approvals';