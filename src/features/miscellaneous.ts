import { api } from '../api';
import { el, showToast, setLoading, openModal, closeModal } from '../ui-utils';
import { formatMoney } from '../utils';

// AUDIT LOGS
interface AuditLogEntry {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  old_values: any;
  new_values: any;
  ip_address: string;
  user_agent: string;
  created_at: string;
  user: { id: string; email: string; name: string } | null;
}

const auditState = {
  entries: [] as AuditLogEntry[],
  total: 0,
  offset: 0,
  limit: 50
};

export async function loadAuditLogs(append = false) {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  const action = (document.getElementById('audit-filter-action') as HTMLSelectElement)?.value || '';
  const entity = (document.getElementById('audit-filter-entity') as HTMLSelectElement)?.value || '';
  const from = (document.getElementById('audit-filter-from') as HTMLInputElement)?.value || '';
  const to = (document.getElementById('audit-filter-to') as HTMLInputElement)?.value || '';

  if (!append) auditState.offset = 0;

  try {
    setLoading(true);
    const params = new URLSearchParams();
    if (action) params.set('action', action);
    if (entity) params.set('entity', entity);
    if (from) params.set('start_date', from);
    if (to) params.set('end_date', to);
    params.set('limit', String(auditState.limit));
    params.set('offset', String(auditState.offset));

    const res: any = await api.get(`/v1/organizations/${organizationId}/audit-logs?${params}`);
    const entries: AuditLogEntry[] = res.logs || [];
    auditState.total = res.total || 0;

    if (append) {
      auditState.entries = [...auditState.entries, ...entries];
    } else {
      auditState.entries = entries;
    }

    renderAuditLogs();
    renderAuditPagination();
  } catch (err) {
    console.error('Failed to load audit logs', err);
    showToast('Failed to load audit logs', 'error');
  } finally {
    setLoading(false);
  }
}

export function renderAuditLogs() {
  const container = document.getElementById('audit-log-list');
  if (!container) return;

  if (auditState.entries.length === 0) {
    container.replaceChildren(el('div', { className: 'empty-state', text: 'No audit log entries found.' }));
    return;
  }

  const items = auditState.entries.map(entry => {
    const details = entry.old_values || entry.new_values
      ? JSON.stringify({ old: entry.old_values || {}, new: entry.new_values || {} })
      : '-';
    const userName = entry.user?.name || entry.user?.email || 'System';
    const time = new Date(entry.created_at).toLocaleString();

    return el('div', { className: 'audit-item' },
      el('div', { className: 'audit-header' },
        el('span', { className: `audit-action audit-action-${entry.action}`, text: entry.action.toUpperCase() }),
        el('span', { className: 'audit-time', text: time })
      ),
      el('div', { className: 'audit-body' },
        el('p', null,
          el('b', { text: 'Entity:' }),
          ` ${entry.entity_type} (${entry.entity_id})`
        ),
        el('p', null, el('b', { text: 'User:' }), ` ${userName}`),
        el('p', null, el('b', { text: 'IP:' }), ` ${entry.ip_address}`),
        el('div', { className: 'audit-details' },
          el('button', { className: 'btn-link view-audit-details-btn', type: 'button', text: 'View Changes' }),
          el('pre', { className: 'audit-json', style: 'display:none;', text: details })
        )
      )
    );
  });
  container.replaceChildren(...items);

  container.querySelectorAll('.view-audit-details-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const pre = (btn as HTMLElement).nextElementSibling as HTMLElement;
      if (pre) pre.style.display = pre.style.display === 'none' ? 'block' : 'none';
    });
  });
}

export function renderAuditPagination() {
  const container = document.getElementById('audit-pagination');
  if (!container) return;

  if (auditState.total <= auditState.limit) {
    container.replaceChildren();
    return;
  }

  const hasMore = auditState.offset + auditState.limit < auditState.total;
  container.replaceChildren(
    hasMore
      ? el('button', { className: 'btn btn-secondary', id: 'load-more-audit-btn', type: 'button', text: 'Load More' })
      : el('p', { style: 'text-align:center;color:var(--mutedForeground);font-size:0.75rem;', text: 'End of logs' })
  );

  document.getElementById('load-more-audit-btn')?.addEventListener('click', () => {
    auditState.offset += auditState.limit;
    loadAuditLogs(true);
  });
}

// BUDGETS
export interface Budget {
  id: string;
  name: string;
  category: string;
  budget_type: string;
  limit_amount: number;
  current_spent: number;
  alert_thresholds: number[];
  start_date: string | null;
  end_date: string | null;
}

export async function loadBudgets() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  try {
    const budgets: Budget[] = await api.get(`/v1/organizations/${organizationId}/budgets`);
    renderBudgets(budgets);
  } catch (err) {
    showToast('Failed to load budgets', 'error');
  }
}

export function renderBudgets(budgets: Budget[]) {
  const container = document.getElementById('budgets-list');
  if (!container) return;

  if (budgets.length === 0) {
    container.replaceChildren(el('div', { className: 'empty-state', text: 'No budgets created yet. Click "New Budget" to set spending limits.' }));
    return;
  }

  const cards = budgets.map(budget => {
    const limit = Number(budget.limit_amount);
    const spent = Number(budget.current_spent || 0);
    const percentage = limit > 0 ? Math.min((spent / limit) * 100, 100) : 0;
    const remaining = limit - spent;
    const progressClass = percentage >= 100 ? 'danger' : percentage >= 75 ? 'warning' : '';

    return el('div', { className: 'budget-card', 'data-id': budget.id },
      el('div', { className: 'budget-card-header' },
        el('div', null,
          el('div', { className: 'budget-card-name', text: budget.name }),
          el('div', { style: 'font-size:0.75rem;color:var(--mutedForeground);text-transform:capitalize;', text: `${budget.budget_type} · ${budget.category}` })
        ),
        el('span', { className: 'budget-card-category', text: budget.category })
      ),
      el('div', { className: 'budget-card-stats' },
        el('div', null,
          el('div', { className: 'budget-stat-label', text: 'Spent' }),
          el('div', { className: 'budget-stat-value', style: `color:${percentage >= 100 ? 'var(--error)' : 'var(--foreground)'}`, text: formatMoney(spent) })
        ),
        el('div', { style: 'text-align:right;' },
          el('div', { className: 'budget-stat-label', text: 'Limit' }),
          el('div', { className: 'budget-stat-value', text: formatMoney(limit) })
        )
      ),
      el('div', { className: 'budget-progress-bar' },
        el('div', { className: `budget-progress-fill ${progressClass}`, style: `width:${percentage}%` })
      ),
      el('div', { className: 'budget-card-footer' },
        el('span', { text: `${percentage.toFixed(0)}% used · ${formatMoney(Math.max(remaining, 0))} remaining` }),
        el('div', { className: 'budget-card-actions' },
          el('button', { className: 'icon-btn edit-budget-btn', type: 'button', 'aria-label': `Edit ${budget.name}`, title: 'Edit' },
            el('span', { className: 'material-icons-round', text: 'edit' })
          )
        )
      )
    );
  });
  container.replaceChildren(...cards);

  container.querySelectorAll('.edit-budget-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).closest('.budget-card')?.getAttribute('data-id');
      if (id) openEditBudgetModal(id);
    });
  });
}

export function openEditBudgetModal(budgetId: string) {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  api.get(`/v1/organizations/${organizationId}/budgets`).then((budgets: any) => {
    const budget = budgets.find((b: any) => b.id === budgetId);
    if (!budget) return;

    (document.getElementById('budget-modal-title') as HTMLElement).textContent = 'Edit Budget';
    (document.getElementById('budgetName') as HTMLInputElement).value = budget.name;
    (document.getElementById('budgetCategory') as HTMLSelectElement).value = budget.category;
    (document.getElementById('budgetType') as HTMLSelectElement).value = budget.budget_type;
    (document.getElementById('budgetLimit') as HTMLInputElement).value = String(budget.limit_amount);
    (document.getElementById('budgetThresholds') as HTMLInputElement).value = (budget.alert_thresholds || []).join(', ');
    if (budget.start_date) (document.getElementById('budgetStartDate') as HTMLInputElement).value = budget.start_date;
    if (budget.end_date) (document.getElementById('budgetEndDate') as HTMLInputElement).value = budget.end_date;
    (document.getElementById('form-budget') as HTMLFormElement).dataset.editId = budgetId;

    const dateRange = document.getElementById('budget-date-range');
    if (dateRange) dateRange.style.display = budget.budget_type === 'custom' ? 'flex' : 'none';

    openModal('modal-budget');
  }).catch(() => showToast('Failed to load budget details', 'error'));
}

export async function loadBudgetAlerts() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  try {
    const alerts: any[] = await api.get(`/v1/organizations/${organizationId}/budgets/alerts`);
    const section = document.getElementById('budget-alerts-section');
    const list = document.getElementById('budget-alerts-list');
    if (!section || !list) return;

    if (alerts.length === 0) {
      section.style.display = 'none';
      return;
    }

    section.style.display = 'block';
    list.replaceChildren(...alerts.map(alert => el('div', { className: 'budget-alert-item', 'data-id': alert.id },
      el('div', { className: 'alert-info' },
        el('span', { className: 'material-icons-round', text: 'warning_amber' }),
        el('span', { text: `${alert.budget?.name || 'Budget'} exceeded ${alert.threshold}% threshold (${formatMoney(alert.current_spent)})` })
      ),
      el('span', { className: 'alert-time', text: new Date(alert.created_at).toLocaleString() })
    )));
  } catch (e) {
    console.error('Failed to load budget alerts', e);
  }
}

// RECURRING TRANSACTIONS
export async function loadRecurringTransactions() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  try {
    const res: any = await api.get(`/v1/organizations/${organizationId}/recurring-transactions`);
    const items: any[] = res.recurringTransactions || [];
    const container = document.getElementById('recurring-list');
    if (!container) return;

    if (items.length === 0) {
      container.replaceChildren(el('div', { className: 'empty-state', text: 'No recurring transactions configured.' }));
      return;
    }

    container.replaceChildren(...items.map(t => el('div', { className: 'txn-item', 'data-id': t.id },
      el('div', { className: `txn-icon ${t.type}` },
        el('span', { className: 'material-icons-round', text: 'update' })
      ),
      el('div', { className: 'txn-details' },
        el('h4', { text: t.description }),
        el('p', { text: `Every ${t.frequency} · Next: ${new Date(t.next_occurrence).toLocaleDateString()}` })
      ),
      el('div', { className: `txn-amount ${t.type}`, text: formatMoney(t.amount) }),
      el('div', { className: 'txn-actions' },
        el('button', { className: 'icon-btn edit-recurring-btn', type: 'button', 'aria-label': `Edit ${t.description}`, title: 'Edit' },
          el('span', { className: 'material-icons-round', text: 'edit' })
        ),
        el('button', { className: 'icon-btn delete-recurring-btn', type: 'button', 'aria-label': `Delete ${t.description}`, title: 'Delete' },
          el('span', { className: 'material-icons-round', text: 'delete' })
        )
      )
    )));

    container.querySelectorAll('.edit-recurring-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = (e.currentTarget as HTMLElement).closest('.txn-item')?.getAttribute('data-id');
        if (id) openEditRecurringModal(id);
      });
    });

    container.querySelectorAll('.delete-recurring-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = (e.currentTarget as HTMLElement).closest('.txn-item')?.getAttribute('data-id');
        if (id && confirm('Delete this recurring transaction?')) {
          try {
            await api.delete(`/v1/organizations/${organizationId}/recurring-transactions/${id}`);
            showToast('Recurring transaction deleted', 'success');
            loadRecurringTransactions();
          } catch { showToast('Failed to delete', 'error'); }
        }
      });
    });
  } catch {
    showToast('Failed to load recurring transactions', 'error');
  }
}

// APPROVALS
export async function loadApprovalRequests() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  try {
    const requests: any[] = await api.get(`/v1/organizations/${organizationId}/approval-requests?status=pending`);
    const container = document.getElementById('approvals-list');
    const badge = document.getElementById('approvals-badge');
    if (!container) return;

    if (badge) {
      badge.textContent = String(requests.length);
      badge.style.display = requests.length > 0 ? 'inline-flex' : 'none';
    }

    if (requests.length === 0) {
      container.replaceChildren(el('div', { className: 'empty-state', text: 'No pending approval requests.' }));
      return;
    }

    container.replaceChildren(...requests.map(req => el('div', { className: 'approval-card', 'data-id': req.id },
      el('div', { className: 'approval-header' },
        el('div', { className: 'avatar', text: req.requested_by?.name?.substring(0, 2).toUpperCase() || '??' }),
        el('div', null,
          el('b', { text: req.requested_by?.name || 'User' }),
          ' requested ',
          el('b', { text: req.action.replace('_', ' ') }),
          el('div', { style: 'font-size:0.75rem;color:var(--mutedForeground);', text: new Date(req.created_at).toLocaleString() })
        )
      ),
      el('div', { className: 'approval-body' },
        el('p', { text: req.reason || 'No reason provided' }),
        el('pre', { className: 'approval-data', text: JSON.stringify(req.payload, null, 2) })
      ),
      el('div', { className: 'approval-footer' },
        el('button', { className: 'btn btn-secondary btn-sm reject-btn', type: 'button', text: 'Reject' }),
        el('button', { className: 'btn btn-primary btn-sm approve-btn', type: 'button', text: 'Approve' })
      )
    )));

    container.querySelectorAll('.approve-btn').forEach(btn => {
      btn.addEventListener('click', () => handleApproval(btn, 'approve'));
    });
    container.querySelectorAll('.reject-btn').forEach(btn => {
      btn.addEventListener('click', () => handleApproval(btn, 'reject'));
    });
  } catch (e) {
    console.error('Failed to load approvals', e);
  }
}

async function handleApproval(btn: Element, action: 'approve' | 'reject') {
  const id = btn.closest('.approval-card')?.getAttribute('data-id');
  const organizationId = localStorage.getItem('organizationId');
  if (!id) return;

  try {
    setLoading(true);
    await api.put(`/v1/organizations/${organizationId}/approval-requests/${id}/${action}`, {});
    showToast(`Request ${action}ed`, 'success');
    loadApprovalRequests();
  } catch (err: any) {
    showToast(err.message || `Failed to ${action}`, 'error');
  } finally {
    setLoading(false);
  }
}

import { initSettlementFlow } from './partners';

export function openEditRecurringModal(id: string) {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  api.get(`/v1/organizations/${organizationId}/recurring-transactions`).then((res: any) => {
    const items: any[] = res.recurringTransactions || [];
    const t = items.find((x: any) => x.id === id);
    if (!t) { showToast('Recurring transaction not found', 'error'); return; }

    (document.getElementById('recurring-modal-title') as HTMLElement).textContent = 'Edit Recurring Transaction';
    const form = document.getElementById('form-recurring') as HTMLFormElement;
    form.dataset.editId = id;

    const typeRadio = form.querySelector(`[name="recurringType"][value="${t.type}"]`) as HTMLInputElement;
    if (typeRadio) typeRadio.checked = true;
    (document.getElementById('recurring-amount') as HTMLInputElement).value = String(t.amount);
    (document.getElementById('recurring-desc') as HTMLInputElement).value = t.description || '';
    (document.getElementById('recurring-partner') as HTMLSelectElement).value = t.partner_id || '';
    (document.getElementById('recurring-service') as HTMLSelectElement).value = t.service_id || '';
    (document.getElementById('recurring-frequency') as HTMLSelectElement).value = t.frequency;
    (document.getElementById('recurring-start') as HTMLInputElement).value = t.next_occurrence?.split('T')[0] || '';
    (document.getElementById('recurring-end') as HTMLInputElement).value = t.end_date?.split('T')[0] || '';
    (document.getElementById('recurring-max-occurrences') as HTMLInputElement).value = t.max_occurrences ? String(t.max_occurrences) : '';

    if (t.day_of_month) {
      (document.getElementById('recurring-day-of-month') as HTMLInputElement).value = String(t.day_of_month);
    }
    if (t.day_of_week !== null && t.day_of_week !== undefined) {
      (document.getElementById('recurring-day-of-week') as HTMLSelectElement).value = String(t.day_of_week);
    }

    // Sync visibility based on frequency
    const freq = t.frequency;
    document.getElementById('recurring-day-of-month-group')?.style.setProperty('display', freq === 'monthly' || freq === 'yearly' ? 'flex' : 'none');
    document.getElementById('recurring-day-of-week-group')?.style.setProperty('display', freq === 'weekly' ? 'flex' : 'none');

    openModal('modal-recurring');
  }).catch(() => showToast('Failed to load recurring details', 'error'));
}

function initRecurringForm() {
  const form = document.getElementById('form-recurring') as HTMLFormElement;

  // Frequency → day visibility toggle
  document.getElementById('recurring-frequency')?.addEventListener('change', (e) => {
    const freq = (e.target as HTMLSelectElement).value;
    document.getElementById('recurring-day-of-month-group')!.style.display = (freq === 'monthly' || freq === 'yearly') ? 'flex' : 'none';
    document.getElementById('recurring-day-of-week-group')!.style.display = freq === 'weekly' ? 'flex' : 'none';
  });

  // Recurring filter
  document.getElementById('recurring-filter-status')?.addEventListener('change', () => loadRecurringTransactions());

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const organizationId = localStorage.getItem('organizationId');
    if (!organizationId) return;

    const editId = form.dataset.editId;
    const type = form.querySelector('input[name="recurringType"]:checked') as HTMLInputElement;
    const amount = parseFloat((document.getElementById('recurring-amount') as HTMLInputElement).value);
    const description = (document.getElementById('recurring-desc') as HTMLInputElement).value;
    const partnerId = (document.getElementById('recurring-partner') as HTMLSelectElement).value;
    const serviceId = (document.getElementById('recurring-service') as HTMLSelectElement).value;
    const frequency = (document.getElementById('recurring-frequency') as HTMLSelectElement).value;
    const dayOfMonth = parseInt((document.getElementById('recurring-day-of-month') as HTMLInputElement).value);
    const dayOfWeek = parseInt((document.getElementById('recurring-day-of-week') as HTMLSelectElement).value);
    const startDate = (document.getElementById('recurring-start') as HTMLInputElement).value;
    const endDate = (document.getElementById('recurring-end') as HTMLInputElement).value;
    const maxOccurrences = (document.getElementById('recurring-max-occurrences') as HTMLInputElement).value;

    const payload: any = {
      type: type.value,
      amount,
      description: description || undefined,
      partner_id: partnerId || null,
      service_id: serviceId || null,
      frequency,
      day_of_month: (frequency === 'monthly' || frequency === 'yearly') && dayOfMonth ? dayOfMonth : null,
      day_of_week: frequency === 'weekly' ? dayOfWeek : null,
      next_occurrence: new Date(startDate).toISOString(),
      end_date: endDate ? new Date(endDate).toISOString() : null,
      max_occurrences: maxOccurrences ? parseInt(maxOccurrences) : null,
    };

    try {
      setLoading(true);
      if (editId) {
        await api.patch(`/v1/organizations/${organizationId}/recurring-transactions/${editId}`, payload);
        showToast('Recurring transaction updated', 'success');
      } else {
        await api.post(`/v1/organizations/${organizationId}/recurring-transactions`, payload);
        showToast('Recurring transaction created', 'success');
      }
      closeModal(document.getElementById('modal-recurring') as HTMLElement);
      form.reset();
      delete form.dataset.editId;
      (document.getElementById('recurring-modal-title') as HTMLElement).textContent = 'New Recurring Transaction';
      (document.getElementById('recurring-start') as HTMLInputElement).value = new Date().toISOString().split('T')[0];
      loadRecurringTransactions();
    } catch (err: any) {
      showToast(err.message || 'Failed to save recurring transaction', 'error');
    } finally {
      setLoading(false);
    }
  });
}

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
    } catch (err: any) {
      showToast(err.message || 'Failed to save budget', 'error');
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
