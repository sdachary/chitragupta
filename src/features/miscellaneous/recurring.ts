import { api } from '../../api';
import { el, showToast, setLoading, openModal, closeModal } from '../../ui-utils';
import { formatMoney, errMsg } from '../../utils';

interface RecurringTransaction {
  id: string;
  type: string;
  amount: number;
  description: string;
  partner_id?: string | null;
  service_id?: string | null;
  frequency: string;
  next_occurrence: string;
  end_date?: string | null;
  max_occurrences?: number | null;
  day_of_month?: number | null;
  day_of_week?: number | null;
}

interface RecurringListResponse {
  recurringTransactions?: RecurringTransaction[];
}

// RECURRING TRANSACTIONS
export async function loadRecurringTransactions() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  try {
    const res = await api.get<RecurringListResponse>(`/v1/organizations/${organizationId}/recurring-transactions`);
    const items: RecurringTransaction[] = res.recurringTransactions || [];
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

export function openEditRecurringModal(id: string) {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  api.get<RecurringListResponse>(`/v1/organizations/${organizationId}/recurring-transactions`).then((res) => {
    const items: RecurringTransaction[] = res.recurringTransactions || [];
    const t = items.find((x) => x.id === id);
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

export function initRecurringForm() {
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

    const payload = {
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
    } catch (err) {
      showToast(errMsg(err) || 'Failed to save recurring transaction', 'error');
    } finally {
      setLoading(false);
    }
  });
}