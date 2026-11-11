import { api } from '../../api';
import { state } from '../../state';
import type { Member } from '../../state';
import { formatMoney, errMsg } from '../../utils';
import { showToast, setLoading, openModal, closeModal, el, populateSelect as populateSelectEl } from '../../ui-utils';
import { loadSettlementStatus } from './settlements';

export async function loadPartners() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  try {
    const res = await api.get<{ members?: Member[] }>(`/v1/organizations/${organizationId}/members`);
    state.members = res.members || [];
    document.dispatchEvent(new CustomEvent('partners-updated'));
  } catch (err) {
    console.error('Failed to load partners', err);
  }
}

export interface Schedule {
  id: string;
  frequency: string;
  day_of_week: number | null;
  day_of_month: number | null;
  run_time: string;
  next_run_at: string;
  last_run_at: string | null;
  is_active: boolean;
}

export function renderPartners(containerId: string = 'partners-list') {
  const container = document.getElementById(containerId);
  if (!container) return;

  const cards = state.members.map(m => {
    const partnerTxns = state.transactions.filter(t => t.partner_id === m.id);
    const invested = partnerTxns.filter(t => t.type === 'investment').reduce((acc, t) => acc + Number(t.amount), 0);
    const withdrawn = partnerTxns.filter(t => t.type === 'withdrawal').reduce((acc, t) => acc + Number(t.amount), 0);

    const silentBadge = m.is_silent ? el('span', { className: 'gst-badge', style: 'margin-left:6px;font-size:0.6rem;', text: 'SILENT' }) : null;
    const gstinBadge = m.gstin ? el('span', { className: 'gst-badge', style: 'margin-left:6px;font-size:0.6rem;background:var(--glow-info);border-color:var(--info);color:var(--info);', text: `GST: ${m.gstin}` }) : null;

    return el('div', { className: 'partner-card', 'data-id': m.id },
      el('div', { className: 'partner-header' },
        el('div', { className: 'avatar large', text: m.member_name.substring(0, 2).toUpperCase() }),
        el('div', {},
          el('div', { className: 'partner-name-display' }, m.member_name, silentBadge, gstinBadge),
          el('div', { className: 'partner-role', text: `${m.role} (${m.ownership_percentage}%)` })
        )
      ),
      el('div', { className: 'partner-stats' },
        el('div', { className: 'p-stat' },
          el('span', { className: 'p-label', text: 'Invested' }),
          el('span', { className: 'p-val green', text: formatMoney(invested) })
        ),
        el('div', { className: 'p-stat' },
          el('span', { className: 'p-label', text: 'Withdrawn' }),
          el('span', { className: 'p-val orange', text: formatMoney(withdrawn) })
        ),
        el('div', { className: 'p-stat highlight' },
          el('span', { className: 'p-label', text: 'Net Equity' }),
          el('span', { className: 'p-val', text: formatMoney(invested - withdrawn) })
        ),
        el('div', { className: 'p-stat edit-ownership' },
          el('button', { className: 'icon-btn edit-ownership-btn', type: 'button', title: 'Edit Ownership', 'aria-label': 'Edit Ownership' },
            el('span', { className: 'material-icons-round', text: 'edit' })
          )
        )
      )
    );
  });

  if (cards.length === 0) {
    container.replaceChildren(el('div', { className: 'empty-state', text: 'No partners yet.' }));
  } else {
    container.replaceChildren(...cards);
  }

  container.querySelectorAll('.edit-ownership-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).closest('.partner-card')?.getAttribute('data-id');
      if (id) {
        openEditPartnerModal(id);
      }
    });
  });
}

export async function openEditPartnerModal(partnerId: string) {
  const partner = state.members.find(m => m.id === partnerId);
  if (!partner) return;

  const form = document.getElementById('form-edit-partner') as HTMLFormElement;
  if (!form) return;

  form.dataset.editId = partnerId;
  (form.querySelector('#editPartnerName') as HTMLInputElement).value = partner.member_name;
  (form.querySelector('#editPartnerOwnership') as HTMLInputElement).value = partner.ownership_percentage.toString();
  (form.querySelector('#editPartnerRole') as HTMLSelectElement).value = partner.role;
  const gstinEl = form.querySelector('#editPartnerGstin') as HTMLInputElement;
  if (gstinEl) gstinEl.value = partner.gstin || '';

  openModal('modal-edit-partner');
}

/** Registers the partners-updated event listener. */
function registerPartnersUpdatedListener(): void {
  document.addEventListener('partners-updated', () => {
    populatePartnerSelect();
    populateEditPartnerSelect();
    populateRecurringPartnerSelect();
    populateEnhancedIncomeSelects();
    renderPartners();
    loadSettlementStatus();
  });
}

/** Registers the shop-setting-changed event listener. */
function registerShopSettingChangedListener(): void {
  document.addEventListener('shop-setting-changed', () => {
    populatePartnerSelect();
    populateEditPartnerSelect();
    populateRecurringPartnerSelect();
    populateEnhancedIncomeSelects();
  });
}

/** Registers the add partner form submit handler. */
function registerAddPartnerFormListener(): void {
  document.getElementById('form-partner')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('partner-email') as HTMLInputElement;
    const name = document.getElementById('partner-name') as HTMLInputElement;
    const ownership = document.getElementById('partner-ownership') as HTMLInputElement;
    const isSilent = (document.getElementById('partner-silent-toggle') as HTMLInputElement).checked;

    try {
      setLoading(true);
      const organizationId = localStorage.getItem('organizationId');
      const gstin = (document.getElementById('partner-gstin') as HTMLInputElement)?.value;

      const payload: { partnerName: string; ownership: number; is_silent: boolean; gstin?: string; email?: string } = {
        partnerName: name.value,
        ownership: Number(ownership.value),
        is_silent: isSilent,
        gstin: gstin || undefined
      };
      if (!isSilent) {
        payload.email = email.value;
      }

      const res = await api.post<{ message?: string; id?: string; member?: Member }>(`/v1/organizations/${organizationId}/invite-partner`, payload);

      showToast(res.message || 'Partner added successfully', 'success');
      if (res.id || res.member) {
        state.members.push((res.member ?? res) as Member);
        document.dispatchEvent(new CustomEvent('partners-updated'));
      }
      closeModal((e.target as HTMLElement).closest('.modal-overlay') as HTMLElement);
      (e.target as HTMLFormElement).reset();
    } catch (error) {
      showToast(errMsg(error) || 'Failed to add partner', 'error');
    } finally {
      setLoading(false);
    }
  });
}

/** Registers the edit partner form submit handler. */
function registerEditPartnerFormListener(): void {
  document.getElementById('form-edit-partner')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const partnerId = form.dataset.editId;
    const name = document.getElementById('editPartnerName') as HTMLInputElement;
    const ownership = document.getElementById('editPartnerOwnership') as HTMLInputElement;
    const role = document.getElementById('editPartnerRole') as HTMLSelectElement;

    try {
      setLoading(true);
      const gstin = (document.getElementById('editPartnerGstin') as HTMLInputElement)?.value;

      const organizationId = localStorage.getItem('organizationId');
      await api.patch(`/v1/organizations/${organizationId}/members/${partnerId}`, {
        member_name: name.value,
        ownership_percentage: Number(ownership.value),
        role: role.value,
        gstin: gstin || null
      });

      showToast('Partner updated successfully', 'success');
      const updatedMembers = await api.get<{ members?: Member[] }>(`/v1/organizations/${organizationId}/members`);
      state.members = updatedMembers.members || [];
      document.dispatchEvent(new CustomEvent('partners-updated'));
      
      closeModal(form.closest('.modal-overlay') as HTMLElement);
      form.reset();
    } catch (error) {
      showToast(errMsg(error) || 'Failed to update partner', 'error');
    } finally {
      setLoading(false);
    }
  });
}

/** Registers the silent partner toggle change handler. */
function registerSilentPartnerToggleListener(): void {
  document.getElementById('partner-silent-toggle')?.addEventListener('change', (e) => {
    const isSilent = (e.target as HTMLInputElement).checked;
    const emailGroup = document.getElementById('partner-email-group');
    const emailInput = document.getElementById('partner-email') as HTMLInputElement;
    const title = document.getElementById('partner-modal-title');
    const submitBtn = document.getElementById('partner-submit-btn');

    if (emailGroup) emailGroup.style.display = isSilent ? 'none' : 'block';
    if (isSilent) {
      emailInput.removeAttribute('required');
      if (title) title.textContent = 'Add Silent Partner';
      if (submitBtn) submitBtn.textContent = 'Add Partner';
    } else {
      emailInput.setAttribute('required', 'required');
      if (title) title.textContent = 'Add Partner';
      if (submitBtn) submitBtn.textContent = 'Add Partner';
    }
  });
}

/** Initializes all select dropdowns with current member data. */
function populateSelect(id: string) {
  const select = document.getElementById(id) as HTMLSelectElement;
  if (!select) return;
  const options: Array<{ value: string; text: string }> = [];
  if (state.members.length > 1 && state.shopEnabled) {
    options.push({ value: 'shop', text: 'Shop / Both' });
  }
  state.members.forEach(m => {
    options.push({ value: m.id, text: m.member_name });
  });
  populateSelectEl(select, options);
}

export function populateEditPartnerSelect() {
  populateSelect('editTxnPartner');
}

export function populateRecurringPartnerSelect() {
  populateSelect('recurring-partner');
}

export function populatePartnerSelect() {
  const partnerSelect = document.getElementById('txnPartner') as HTMLSelectElement;
  if (partnerSelect) {
    const options: Array<{ value: string; text: string }> = [];
    if (state.members.length > 1 && state.shopEnabled) {
      options.push({ value: 'shop', text: 'Shop / Both' });
    }
    state.members.forEach(m => {
      options.push({ value: m.id, text: m.member_name });
    });
    populateSelectEl(partnerSelect, options);

    const type = (document.querySelector('input[name="txnType"]:checked') as HTMLInputElement)?.value;
    if (state.members.length > 1 && state.shopEnabled) {
      const shopOption = partnerSelect.querySelector('option[value="shop"]') as HTMLOptionElement;
      if (type === 'income' || type === 'expense') {
        if (shopOption) shopOption.style.display = '';
      } else {
        if (shopOption) shopOption.style.display = 'none';
        if (partnerSelect.value === 'shop' || partnerSelect.value === '') {
           partnerSelect.value = state.members[0]?.id || '';
        }
      }
    } else {
      if (partnerSelect.value === 'shop' || partnerSelect.value === '') {
        partnerSelect.value = state.members[0]?.id || '';
      }
    }
  }

  const filterPartner = document.getElementById('filter-partner') as HTMLSelectElement;
  if (filterPartner) {
    populateSelectEl(filterPartner, [
      { value: 'all', text: 'All Partners' },
      ...state.members.map(m => ({ value: m.id, text: m.member_name }))
    ]);
  }
}

export function populateEnhancedIncomeSelects() {
  const selects = [
    document.getElementById('txnExpenseBorneBy'),
    document.getElementById('editTxnExpenseBorneBy'),
    document.getElementById('txnAmountReceivedBy'),
    document.getElementById('editTxnAmountReceivedBy')
  ];

  selects.forEach(sel => {
    if (sel) {
      const s = sel as HTMLSelectElement;
      const val = s.value;
      const isAmountReceived = s.id.includes('AmountReceivedBy');
      
      const opts: Array<{ value: string; text: string }> = [];
      opts.push(isAmountReceived ? { value: 'pending', text: 'Pending' } : { value: '', text: 'None' });
      if (state.shopEnabled) {
        opts.push({ value: 'shop', text: 'Shop / Central Cash Box' });
      }
      state.members.forEach(m => {
        opts.push({ value: m.id, text: m.member_name });
      });
      populateSelectEl(s, opts);
      
      if (state.members.length === 1) {
        s.value = state.members[0].id;
      } else {
        s.value = val || (isAmountReceived ? 'pending' : '');
      }
    }
  });
}

export function initPartnerListeners() {
  registerPartnersUpdatedListener();
  registerShopSettingChangedListener();
  registerAddPartnerFormListener();
  registerEditPartnerFormListener();
  registerSilentPartnerToggleListener();
}