import { api } from '../api';
import { showToast, setLoading, openModal, closeModal } from '../ui-utils';
import { escHtml, formatMoney } from '../utils';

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
    showToast('Failed to load audit logs', 'error');
  } finally {
    setLoading(false);
  }
}

export function renderAuditLogs() {
  const container = document.getElementById('audit-log-list');
  if (!container) return;

  if (auditState.entries.length === 0) {
    container.innerHTML = '<div class="empty-state">No audit log entries found.</div>';
    return;
  }

  let html = '';
  auditState.entries.forEach(entry => {
    const details = entry.old_values || entry.new_values
      ? JSON.stringify({ old: entry.old_values || {}, new: entry.new_values || {} })
      : '-';
    const userName = entry.user?.name || entry.user?.email || 'System';
    const time = new Date(entry.created_at).toLocaleString();

    html += `
      <div class="audit-item">
        <div class="audit-header">
          <span class="audit-action audit-action-${entry.action}">${escHtml(entry.action.toUpperCase())}</span>
          <span class="audit-time">${escHtml(time)}</span>
        </div>
        <div class="audit-body">
          <p><b>Entity:</b> ${escHtml(entry.entity_type)} (${escHtml(entry.entity_id)})</p>
          <p><b>User:</b> ${escHtml(userName)}</p>
          <p><b>IP:</b> ${escHtml(entry.ip_address)}</p>
          <div class="audit-details">
            <button class="btn-link view-audit-details-btn">View Changes</button>
            <pre class="audit-json" style="display:none;">${escHtml(details)}</pre>
          </div>
        </div>
      </div>
    `;
  });
  container.innerHTML = html;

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
    container.innerHTML = '';
    return;
  }

  const hasMore = auditState.offset + auditState.limit < auditState.total;
  container.innerHTML = hasMore ? `<button class="btn btn-secondary" id="load-more-audit-btn">Load More</button>` : '<p style="text-align:center;color:var(--mutedForeground);font-size:0.75rem;">End of logs</p>';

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
    container.innerHTML = '<div class="empty-state">No budgets created yet. Click "New Budget" to set spending limits.</div>';
    return;
  }

  let html = '';
  budgets.forEach(budget => {
    const limit = Number(budget.limit_amount);
    const spent = Number(budget.current_spent || 0);
    const percentage = limit > 0 ? Math.min((spent / limit) * 100, 100) : 0;
    const remaining = limit - spent;
    const progressClass = percentage >= 100 ? 'danger' : percentage >= 75 ? 'warning' : '';

    html += `
      <div class="budget-card" data-id="${escHtml(budget.id)}">
        <div class="budget-card-header">
          <div>
            <div class="budget-card-name">${escHtml(budget.name)}</div>
            <div style="font-size:0.75rem;color:var(--mutedForeground);text-transform:capitalize;">${escHtml(budget.budget_type)} · ${escHtml(budget.category)}</div>
          </div>
          <span class="budget-card-category">${escHtml(budget.category)}</span>
        </div>
        <div class="budget-card-stats">
          <div>
            <div class="budget-stat-label">Spent</div>
            <div class="budget-stat-value" style="color:${percentage >= 100 ? 'var(--error)' : 'var(--foreground)'}">${formatMoney(spent)}</div>
          </div>
          <div style="text-align:right;">
            <div class="budget-stat-label">Limit</div>
            <div class="budget-stat-value">${formatMoney(limit)}</div>
          </div>
        </div>
        <div class="budget-progress-bar">
          <div class="budget-progress-fill ${progressClass}" style="width:${percentage}%"></div>
        </div>
        <div class="budget-card-footer">
          <span>${percentage.toFixed(0)}% used · ${formatMoney(Math.max(remaining, 0))} remaining</span>
          <div class="budget-card-actions">
            <button class="icon-btn edit-budget-btn" title="Edit"><span class="material-icons-round">edit</span></button>
          </div>
        </div>
      </div>
    `;
  });
  container.innerHTML = html;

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
    list.innerHTML = alerts.map(alert => `
      <div class="budget-alert-item" data-id="${escHtml(alert.id)}">
        <div class="alert-info">
          <span class="material-icons-round">warning_amber</span>
          <span>${escHtml(alert.budget?.name || 'Budget')} exceeded ${alert.threshold}% threshold (${formatMoney(alert.current_spent)})</span>
        </div>
        <span class="alert-time">${new Date(alert.created_at).toLocaleString()}</span>
      </div>
    `).join('');
  } catch {
    console.error('Failed to load budget alerts');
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
      container.innerHTML = '<div class="empty-state">No recurring transactions configured.</div>';
      return;
    }

    container.innerHTML = items.map(t => `
      <div class="txn-item" data-id="${escHtml(t.id)}">
        <div class="txn-icon ${escHtml(t.type)}">
          <span class="material-icons-round">update</span>
        </div>
        <div class="txn-details">
          <h4>${escHtml(t.description)}</h4>
          <p>Every ${escHtml(t.frequency)} · Next: ${new Date(t.next_occurrence).toLocaleDateString()}</p>
        </div>
        <div class="txn-amount ${escHtml(t.type)}">${formatMoney(t.amount)}</div>
        <div class="txn-actions">
          <button class="icon-btn edit-recurring-btn" title="Edit"><span class="material-icons-round">edit</span></button>
          <button class="icon-btn delete-recurring-btn" title="Delete"><span class="material-icons-round">delete</span></button>
        </div>
      </div>
    `).join('');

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
      container.innerHTML = '<div class="empty-state">No pending approval requests.</div>';
      return;
    }

    container.innerHTML = requests.map(req => `
      <div class="approval-card" data-id="${escHtml(req.id)}">
        <div class="approval-header">
          <div class="avatar">${escHtml(req.requested_by?.name?.substring(0, 2).toUpperCase() || '??')}</div>
          <div>
            <b>${escHtml(req.requested_by?.name || 'User')}</b> requested <b>${escHtml(req.action.replace('_', ' '))}</b>
            <div style="font-size:0.75rem;color:var(--mutedForeground);">${new Date(req.created_at).toLocaleString()}</div>
          </div>
        </div>
        <div class="approval-body">
          <p>${escHtml(req.reason || 'No reason provided')}</p>
          <pre class="approval-data">${escHtml(JSON.stringify(req.payload, null, 2))}</pre>
        </div>
        <div class="approval-footer">
          <button class="btn btn-secondary btn-sm reject-btn">Reject</button>
          <button class="btn btn-primary btn-sm approve-btn">Approve</button>
        </div>
      </div>
    `).join('');

    container.querySelectorAll('.approve-btn').forEach(btn => {
      btn.addEventListener('click', () => handleApproval(btn, 'approve'));
    });
    container.querySelectorAll('.reject-btn').forEach(btn => {
      btn.addEventListener('click', () => handleApproval(btn, 'reject'));
    });
  } catch {
    console.error('Failed to load approvals');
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
