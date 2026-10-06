import { api } from '../../api';
import { el, showToast, openModal } from '../../ui-utils';
import { formatMoney } from '../../utils';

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

export interface BudgetAlert {
  id: string;
  budget?: { name?: string } | null;
  threshold: number;
  current_spent: number;
  created_at: string;
}

export async function loadBudgets() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  try {
    const budgets = await api.get<Budget[]>(`/v1/organizations/${organizationId}/budgets`);
    renderBudgets(budgets);
  } catch {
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

  api.get<Budget[]>(`/v1/organizations/${organizationId}/budgets`).then((budgets) => {
    const budget = budgets.find((b) => b.id === budgetId);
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
    const alerts = await api.get<BudgetAlert[]>(`/v1/organizations/${organizationId}/budgets/alerts`);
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