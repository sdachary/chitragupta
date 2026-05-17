import { api } from '../api';
import { state } from '../state';
import { formatMoney, escHtml } from '../utils';
import { showToast, setLoading, openModal, closeModal } from '../ui-utils';

export async function loadPartners() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  try {
    const members = await api.get(`/businesses/${organizationId}/members`);
    state.members = members;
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

  let html = '';
  state.members.forEach(m => {
    const partnerTxns = state.transactions.filter(t => t.partner_id === m.id);
    const invested = partnerTxns.filter(t => t.type === 'investment').reduce((acc, t) => acc + Number(t.amount), 0);
    const withdrawn = partnerTxns.filter(t => t.type === 'withdrawal').reduce((acc, t) => acc + Number(t.amount), 0);
    
    const silentBadge = m.is_silent ? '<span class="gst-badge" style="margin-left:6px;font-size:0.6rem;">SILENT</span>' : '';
    html += `
       <div class="partner-card" data-id="${m.id}">
         <div class="partner-header">
           <div class="avatar large">${m.member_name.substring(0, 2).toUpperCase()}</div>
           <div>
             <div class="partner-name-display">${m.member_name}${silentBadge}</div>
             <div class="partner-role">${m.role} (${m.ownership_percentage}%)</div>
           </div>
         </div>
        <div class="partner-stats">
          <div class="p-stat">
            <span class="p-label">Invested</span>
            <span class="p-val green">${formatMoney(invested)}</span>
          </div>
          <div class="p-stat">
            <span class="p-label">Withdrawn</span>
            <span class="p-val orange">${formatMoney(withdrawn)}</span>
          </div>
          <div class="p-stat highlight">
            <span class="p-label">Net Equity</span>
            <span class="p-val">${formatMoney(invested - withdrawn)}</span>
          </div>
          <div class="p-stat edit-ownership">
            <button class="icon-btn edit-ownership-btn" title="Edit Ownership"><span class="material-icons-round">edit</span></button>
          </div>
        </div>
      </div>
    `;
  });
  container.innerHTML = html || '<div class="empty-state">No partners yet.</div>';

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

  openModal('modal-edit-partner');
}

export function initPartnerListeners() {
  document.addEventListener('partners-updated', () => {
    populatePartnerSelect();
    populateEditPartnerSelect();
    populateEnhancedIncomeSelects();
    renderPartners();
    loadSettlementStatus();
  });

  document.getElementById('form-partner')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('partner-email') as HTMLInputElement;
    const name = document.getElementById('partner-name') as HTMLInputElement;
    const ownership = document.getElementById('partner-ownership') as HTMLInputElement;
    const isSilent = (document.getElementById('partner-silent-toggle') as HTMLInputElement).checked;

    try {
      setLoading(true);
      const organizationId = localStorage.getItem('organizationId');
      const payload: any = {
        partnerName: name.value,
        ownership: Number(ownership.value),
        is_silent: isSilent
      };
      if (!isSilent) {
        payload.email = email.value;
      }

      const res = await api.post(`/businesses/${organizationId}/invite-partner`, payload);

      showToast(res.message || 'Partner added successfully', 'success');
      if (res.id || res.member) {
        state.members.push(res.member || res);
        document.dispatchEvent(new CustomEvent('partners-updated'));
      }
      closeModal((e.target as HTMLElement).closest('.modal-overlay') as HTMLElement);
      (e.target as HTMLFormElement).reset();
    } catch (error: any) {
      showToast(error.error || error.message || 'Failed to add partner', 'error');
    } finally {
      setLoading(false);
    }
  });

  document.getElementById('form-edit-partner')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const partnerId = form.dataset.editId;
    const name = document.getElementById('editPartnerName') as HTMLInputElement;
    const ownership = document.getElementById('editPartnerOwnership') as HTMLInputElement;
    const role = document.getElementById('editPartnerRole') as HTMLSelectElement;

    try {
      setLoading(true);
      const organizationId = localStorage.getItem('organizationId');
      await api.patch(`/businesses/${organizationId}/partners/${partnerId}`, {
        member_name: name.value,
        ownership_percentage: Number(ownership.value),
        role: role.value
      });

      showToast('Partner updated successfully', 'success');
      const updatedMembers = await api.get(`/businesses/${organizationId}/members`);
      state.members = updatedMembers;
      document.dispatchEvent(new CustomEvent('partners-updated'));
      
      closeModal(form.closest('.modal-overlay') as HTMLElement);
      form.reset();
    } catch (error: any) {
      showToast(error.message || 'Failed to update partner', 'error');
    } finally {
      setLoading(false);
    }
  });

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

export async function loadSettlementStatus() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  // Helper to toggle settlement-related UI visibility
  const setSettlementVisible = (visible: boolean) => {
    const ids = ['settlement-card', 'settle-up-btn'];
    ids.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = visible ? '' : 'none';
    });
    // Hide the settlements nav link and full view for single owners
    const navItem = document.querySelector('.nav-item[data-target="settlements"]') as HTMLElement;
    const viewSettlements = document.getElementById('view-settlements');
    if (navItem) navItem.style.display = visible ? '' : 'none';
    if (viewSettlements) viewSettlements.style.display = visible ? '' : 'none';
  };

  // Single-owner orgs have no partners to settle with
  if (state.members.length <= 1) {
    setSettlementVisible(false);
    return;
  }

  setSettlementVisible(true);
  try {
    const res: any = await api.get(`/businesses/${organizationId}/settlements/calculate`);
    const incomeEl = document.getElementById('settlement-income');
    const expenseEl = document.getElementById('settlement-expense');
    const profitEl = document.getElementById('settlement-profit');
    const balancesEl = document.getElementById('settlement-balances');
    
    if (incomeEl) incomeEl.textContent = formatMoney(res.income || 0);
    if (expenseEl) expenseEl.textContent = formatMoney(res.expense || 0);
    if (profitEl) profitEl.textContent = formatMoney(res.netProfit || 0);
    
    if (balancesEl && res.balances) {
      renderSettlementBalances(res, balancesEl);
    }
  } catch (err) {
    console.error('Failed to load settlement status', err);
  }
}

export function initSettlementFlow() {
  // Single-owner orgs don't need settlement flows
  if (state.members.length <= 1) return;

  const form = document.getElementById('form-settle-p2p') as HTMLFormElement;
  if (!form) return;

  const flowTypes = form.querySelectorAll('input[name="settleFlowType"]');
  const fromSelect = form.querySelector('#settleFromPartner') as HTMLSelectElement;
  const toSelect = form.querySelector('#settleToPartner') as HTMLSelectElement;

  const updateSelects = () => {
    const type = (form.querySelector('input[name="settleFlowType"]:checked') as HTMLInputElement).value;
    let fromOptions = '';
    let toOptions = '';

    state.members.forEach(m => {
      fromOptions += `<option value="${m.id}">${escHtml(m.member_name)}</option>`;
      toOptions += `<option value="${m.id}">${escHtml(m.member_name)}</option>`;
    });

    if (type === 'p2b') {
      toOptions = '<option value="business">Business Account</option>';
    }

    fromSelect.innerHTML = fromOptions;
    toSelect.innerHTML = toOptions;
  };

  flowTypes.forEach(radio => {
    radio.addEventListener('change', updateSelects);
  });

  updateSelects();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const type = (form.querySelector('input[name="settleFlowType"]:checked') as HTMLInputElement).value;
    const fromId = fromSelect.value;
    const toId = toSelect.value;
    const amount = Number((form.querySelector('#settleAmount') as HTMLInputElement).value);
    const purpose = (form.querySelector('#settlePurpose') as HTMLSelectElement).value;
    const notes = (form.querySelector('#settleNotes') as HTMLInputElement).value;

    try {
      setLoading(true);
      const organizationId = localStorage.getItem('organizationId');
      
      // We record this as a 'settlement' type transaction
      // For P2P: partner_id = fromId, amount_received_by = toId
      // For P2B: partner_id = fromId, type = withdrawal (or settlement with recipient=business)
      
      const payload: any = {
        type: 'settlement',
        amount: amount,
        description: `${purpose.toUpperCase().replace('_', ' ')}: ${notes || 'Partner Settlement'}`,
        partner_id: fromId,
        created_at: new Date().toISOString(),
      };

      if (type === 'p2p') {
        payload.amount_received_by = toId;
      } else {
        payload.amount_received_by = null; // To business
      }

      await api.post(`/businesses/${organizationId}/transactions`, payload);
      
      showToast('Settlement recorded successfully', 'success');
      closeModal(form.closest('.modal-overlay') as HTMLElement);
      form.reset();
      updateSelects();
      
      // Refresh data
      document.dispatchEvent(new CustomEvent('transaction-updated'));
      loadSettlementStatus();
    } catch (err: any) {
      showToast(err.message || 'Failed to record settlement', 'error');
    } finally {
      setLoading(false);
    }
  });
}
export function openQuickSettleModal(txnId: string) {
  const txn = state.paginatedData.transactions.find(t => t.id === txnId) || state.transactions.find(t => t.id === txnId);
  if (!txn) return;

  const form = document.getElementById('form-settle-p2p') as HTMLFormElement;
  if (!form) return;

  form.reset();
  openModal('modal-settle');

  const amountInput = form.querySelector('#settleAmount') as HTMLInputElement;
  const purposeSelect = form.querySelector('#settlePurpose') as HTMLSelectElement;
  const fromSelect = form.querySelector('#settleFromPartner') as HTMLSelectElement;
  const toSelect = form.querySelector('#settleToPartner') as HTMLSelectElement;
  const flowTypeP2P = form.querySelector('input[value="p2p"]') as HTMLInputElement;

  // Auto-detect split amount (50/50 logic for quick settle)
  const amount = Number(txn.amount);
  const share = amount / (state.members.length || 2);
  
  if (amountInput) amountInput.value = share.toFixed(2);
  
  if (txn.type === 'expense') {
    if (purposeSelect) purposeSelect.value = 'reimbursement';
    // If Partner A paid, Partner B pays Partner A
    if (fromSelect && toSelect && flowTypeP2P) {
       flowTypeP2P.checked = true;
       // Trigger change to update selects
       flowTypeP2P.dispatchEvent(new Event('change'));
       
       if (txn.expense_borne_by) {
         toSelect.value = txn.expense_borne_by;
         // Set 'From' to another partner
         const other = state.members.find(m => m.id !== txn.expense_borne_by);
         if (other) fromSelect.value = other.id;
       }
    }
  } else if (txn.type === 'income') {
    if (purposeSelect) purposeSelect.value = 'revenue_sharing';
    if (fromSelect && toSelect && flowTypeP2P) {
       flowTypeP2P.checked = true;
       flowTypeP2P.dispatchEvent(new Event('change'));
       
       if (txn.amount_received_by) {
         fromSelect.value = txn.amount_received_by;
         const other = state.members.find(m => m.id !== txn.amount_received_by);
         if (other) toSelect.value = other.id;
       }
    }
  }

  const notesInput = form.querySelector('#settleNotes') as HTMLInputElement;
  if (notesInput) notesInput.value = `Split for: ${txn.description}`;
}

function renderSettlementBalances(res: any, balancesEl: HTMLElement) {
  const members = state.members;
  balancesEl.innerHTML = `
    <h4 style="font-size:0.75rem;font-weight:600;letter-spacing:0.1em;text-transform:uppercase;margin-bottom:0.75rem;color:var(--mutedForeground);">
      Partner Balances & Payouts
    </h4>
    <p style="font-size:0.7rem; color:var(--mutedForeground); margin-bottom:1rem; line-height:1.4;">
      <b style="color:var(--success)">Positive (+)</b>: To be received from Business (Share + Reimbursables)<br>
      <b style="color:var(--error)">Negative (-)</b>: To be paid to Business (Excess Withdrawal/Costs)
    </p>
  `;
  
  for (const [memberId, balance] of Object.entries(res.balances)) {
    const member = members.find(m => m.id === memberId);
    const name = member?.member_name || memberId.substring(0, 8);
    const bal = balance as number;
    const profitShare = (res.profitShares?.[memberId] || 0) as number;
    const reimbursement = (res.reimbursements?.[memberId] || 0) as number;
    
    const action = bal > 0 ? 'Receive from Business' : bal < 0 ? 'Pay to Business' : 'All Settled (Zero Balance)';
    
    balancesEl.innerHTML += `
      <div style="display:flex;flex-direction:column;padding:12px 0;border-bottom:1px solid var(--border);">
        <div style="display:flex;justify-content:space-between;font-size:0.875rem;margin-bottom:4px;">
          <span style="font-weight:700;">${escHtml(name)}</span>
          <span style="font-family:var(--font-mono);font-weight:800;color:${Math.abs(bal) < 0.01 ? 'var(--mutedForeground)' : bal > 0 ? 'var(--success)' : 'var(--error)'}">
            ${formatMoney(bal)}
          </span>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;opacity:0.8;">
          <div style="font-size:0.65rem;">
            <span style="color:var(--mutedForeground);">Reimbursement:</span><br>
            <b style="color:var(--info);">${formatMoney(reimbursement)}</b>
          </div>
          <div style="font-size:0.65rem;">
            <span style="color:var(--mutedForeground);">Profit Share:</span><br>
            <b style="color:${profitShare >= 0 ? 'var(--success)' : 'var(--error)'};">${formatMoney(profitShare)}</b>
          </div>
        </div>
        <div style="font-size:0.7rem; color:${bal > 0 ? 'var(--success)' : bal < 0 ? 'var(--error)' : 'var(--mutedForeground)'}; font-weight:600; text-transform:uppercase; letter-spacing:0.05em; background:var(--background); padding:4px 8px; border-radius:4px; display:inline-block; width:fit-content;">
          ${escHtml(action)}
        </div>
      </div>`;
  }

  if (res.p2pSettlements && res.p2pSettlements.length > 0) {
    balancesEl.innerHTML += `
      <h4 style="font-size:0.75rem;font-weight:600;letter-spacing:0.1em;text-transform:uppercase;margin:1.5rem 0 0.75rem;color:var(--mutedForeground);">
        Peer-to-Peer (Direct) Settlements
      </h4>
      <p style="font-size:0.7rem; color:var(--mutedForeground); margin-bottom:1rem; line-height:1.4;">
        Optimized transfers between partners to settle individual expenses and revenue collections.
      </p>
    `;
    res.p2pSettlements.forEach((s: any) => {
      balancesEl.innerHTML += `
        <div style="padding:12px;background:var(--glow-info);border-radius:12px;border:1px solid var(--info);margin-bottom:8px;box-shadow:0 2px 8px rgba(0,0,0,0.05);">
          <div style="font-size:0.875rem;display:flex;justify-content:space-between;align-items:center;">
            <span style="display:flex;align-items:center;gap:6px;">
              <b style="color:var(--foreground)">${escHtml(s.fromName)}</b> 
              <span class="material-icons-round" style="font-size:1rem;color:var(--info);">arrow_forward</span>
              <b style="color:var(--foreground)">${escHtml(s.toName)}</b>
            </span>
            <span style="font-family:var(--font-mono);font-weight:800;color:var(--info);">${formatMoney(s.amount)}</span>
          </div>
          <div style="font-size:0.65rem;text-transform:uppercase;letter-spacing:0.05em;color:var(--info);margin-top:4px;opacity:0.8;">
            Direct Peer Transfer
          </div>
        </div>
      `;
    });
  } else {
    balancesEl.innerHTML += `
      <div style="padding:1rem;text-align:center;color:var(--mutedForeground);font-size:0.8rem;border:1px dashed var(--border);border-radius:12px;margin-top:1.5rem;">
        No peer-to-peer transfers required.
      </div>
    `;
  }
}

export async function loadSettlementSchedules() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  try {
    const schedules: Schedule[] = await api.get(`/v1/organizations/${organizationId}/settlement-schedules`);
    const container = document.getElementById('settlement-schedules-list');
    if (!container) return;
    if (schedules.length === 0) {
      container.innerHTML = '<div class="empty-state">No settlement schedules configured.</div>';
      return;
    }
    container.innerHTML = schedules.map(s => {
      const freqDetail = s.frequency === 'weekly' ? ` (${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][s.day_of_week || 0]})` :
                         s.frequency === 'monthly' || s.frequency === 'quarterly' ? ` (day ${s.day_of_month || 1})` : '';
      return `
        <div class="budget-card" data-id="${escHtml(s.id)}" style="margin-bottom:0.75rem;">
          <div class="budget-card-header">
            <div>
              <div class="budget-card-name" style="text-transform:capitalize;">${escHtml(s.frequency)}${escHtml(freqDetail)}</div>
              <div style="font-size:0.75rem;color:var(--mutedForeground);">
                Runs at ${escHtml(s.run_time?.substring(0, 5))} · Next: ${s.next_run_at ? new Date(s.next_run_at).toLocaleString() : 'N/A'}
                ${s.last_run_at ? ` · Last: ${new Date(s.last_run_at).toLocaleString()}` : ''}
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span style="font-size:0.625rem;letter-spacing:0.1em;text-transform:uppercase;padding:2px 8px;border:1px solid ${s.is_active ? 'var(--success)' : 'var(--border)'};color:${s.is_active ? 'var(--success)' : 'var(--mutedForeground)'}">
                ${s.is_active ? 'Active' : 'Inactive'}
              </span>
              <button class="icon-btn delete-schedule-btn" title="Delete"><span class="material-icons-round">delete</span></button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('.delete-schedule-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const id = (e.currentTarget as HTMLElement).closest('.budget-card')?.getAttribute('data-id');
        if (id && confirm('Are you sure you want to delete this schedule?')) {
          try {
            await api.delete(`/v1/organizations/${organizationId}/settlement-schedules/${id}`);
            showToast('Schedule deleted', 'success');
            loadSettlementSchedules();
          } catch {
            showToast('Failed to delete schedule', 'error');
          }
        }
      });
    });
  } catch (err) {
    console.error('Failed to load settlement schedules', err);
  }
}

export function populateEditPartnerSelect() {
  const partnerSelect = document.getElementById('editTxnPartner') as HTMLSelectElement;
  if (partnerSelect) {
    let options = '';
    if (state.members.length > 1) {
      options = '<option value="shop">Shop / Both</option>';
    }
    state.members.forEach(m => {
      options += `<option value="${m.id}">${escHtml(m.member_name)}</option>`;
    });
    partnerSelect.innerHTML = options;
  }
}

export function populatePartnerSelect() {
  const partnerSelect = document.getElementById('txnPartner') as HTMLSelectElement;
  if (partnerSelect) {
    let options = '';
    if (state.members.length > 1) {
      options = '<option value="shop">Shop / Both</option>';
    }
    state.members.forEach(m => {
      options += `<option value="${m.id}">${escHtml(m.member_name)}</option>`;
    });
    partnerSelect.innerHTML = options;

    const type = (document.querySelector('input[name="txnType"]:checked') as HTMLInputElement)?.value;
    if (state.members.length > 1) {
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
      partnerSelect.value = state.members[0]?.id || '';
    }
  }

  const filterPartner = document.getElementById('filter-partner') as HTMLSelectElement;
  if (filterPartner) {
    let options = '<option value="all">All Partners</option>';
    state.members.forEach(m => {
      options += `<option value="${m.id}">${escHtml(m.member_name)}</option>`;
    });
    filterPartner.innerHTML = options;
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
      let options = s.id.includes('AmountReceivedBy') ? '<option value="pending">Pending</option>' : '<option value="">None</option>';
      state.members.forEach(m => {
        options += `<option value="${m.id}">${escHtml(m.member_name)}</option>`;
      });
      s.innerHTML = options;
      
      if (state.members.length === 1) {
        s.value = state.members[0].id;
      } else {
        s.value = val || (s.id.includes('AmountReceivedBy') ? 'pending' : '');
      }
    }
  });
}
