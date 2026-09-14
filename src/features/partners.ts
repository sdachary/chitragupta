import { api } from '../api';
import { state } from '../state';
import { formatMoney } from '../utils';
import { showToast, setLoading, openModal, closeModal, el, populateSelect as populateSelectEl } from '../ui-utils';

export async function loadPartners() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  try {
    const res = await api.get(`/v1/organizations/${organizationId}/members`);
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

export function initPartnerListeners() {
  document.addEventListener('partners-updated', () => {
    populatePartnerSelect();
    populateEditPartnerSelect();
    populateRecurringPartnerSelect();
    populateEnhancedIncomeSelects();
    renderPartners();
    loadSettlementStatus();
  });

  document.addEventListener('shop-setting-changed', () => {
    populatePartnerSelect();
    populateEditPartnerSelect();
    populateRecurringPartnerSelect();
    populateEnhancedIncomeSelects();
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
      const gstin = (document.getElementById('partner-gstin') as HTMLInputElement)?.value;

      const payload: any = {
        partnerName: name.value,
        ownership: Number(ownership.value),
        is_silent: isSilent,
        gstin: gstin || undefined
      };
      if (!isSilent) {
        payload.email = email.value;
      }

      const res = await api.post(`/v1/organizations/${organizationId}/invite-partner`, payload);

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
      const gstin = (document.getElementById('editPartnerGstin') as HTMLInputElement)?.value;

      const organizationId = localStorage.getItem('organizationId');
      await api.patch(`/v1/organizations/${organizationId}/members/${partnerId}`, {
        member_name: name.value,
        ownership_percentage: Number(ownership.value),
        role: role.value,
        gstin: gstin || null
      });

      showToast('Partner updated successfully', 'success');
      const updatedMembers = await api.get(`/v1/organizations/${organizationId}/members`);
      state.members = updatedMembers.members || [];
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

  const activeMembers = state.members.filter(m => !m.is_silent);
  // Single-owner orgs have no partners to settle with
  if (activeMembers.length <= 1) {
    setSettlementVisible(false);
    return;
  }

  setSettlementVisible(true);
  try {
    const res: any = await api.get(`/v1/organizations/${organizationId}/settlements/calculate`);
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
  const activeMembers = state.members.filter(m => !m.is_silent);
  // Single-owner orgs don't need settlement flows
  if (activeMembers.length <= 1) return;

  const form = document.getElementById('form-settle-p2p') as HTMLFormElement;
  if (!form) return;

  const flowTypes = form.querySelectorAll('input[name="settleFlowType"]');
  const fromSelect = form.querySelector('#settleFromPartner') as HTMLSelectElement;
  const toSelect = form.querySelector('#settleToPartner') as HTMLSelectElement;

  const updateSelects = () => {
    const type = (form.querySelector('input[name="settleFlowType"]:checked') as HTMLInputElement).value;
    const options = activeMembers.map(m => ({ value: m.id, text: m.member_name }));
    populateSelectEl(fromSelect, options);
    populateSelectEl(toSelect, type === 'p2b' ? [{ value: 'business', text: 'Business Account' }] : options);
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

      await api.post(`/v1/organizations/${organizationId}/transactions`, payload);
      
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

  // Auto-detect split amount (equal split logic for quick settle)
  const activeMembers = state.members.filter(m => !m.is_silent);
  const amount = Number(txn.amount);
  const share = amount / Math.max(activeMembers.length, 2);
  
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

  const balanceCards = Object.entries(res.combinedBalances || res.operationalBalances || {}).map(([memberId, balance]) => {
    const member = members.find(m => m.id === memberId);
    const name = member?.member_name || memberId.substring(0, 8);
    const ownership = member?.ownership_percentage || 0;
    const bal = balance as number;
    const paid = (res.expensesPaid?.[memberId] || 0) as number;
    const share = (res.expectedExpenseShare?.[memberId] || 0) as number;
    const opBal = (res.operationalBalances?.[memberId] || 0) as number;
    const profitBal = (res.profitBalances?.[memberId] || 0) as number;

    const actionText = bal > 0.01 ? 'Net Creditor — To Receive' : bal < -0.01 ? 'Net Debtor — Owes Settlement' : 'Fully Settled';
    const actionColor = bal > 0.01 ? 'var(--success)' : bal < -0.01 ? 'var(--error)' : 'var(--mutedForeground)';
    const balanceSign = bal > 0.01 ? '+' : '';

    return el('div', { style: 'padding:12px;border:1px solid var(--border);border-radius:12px;background:var(--background);' },
      el('div', { style: 'display:flex;justify-content:space-between;font-size:0.875rem;margin-bottom:8px;font-weight:700;' },
        el('span', null, name, el('span', { style: 'font-weight:400;font-size:0.75rem;color:var(--mutedForeground);', text: `(${ownership}%)` })),
        el('span', { style: `font-family:var(--font-mono);font-weight:800;font-size:1.1rem;color:${actionColor}`, text: `${balanceSign}${formatMoney(bal)}` })
      ),
      el('div', { style: 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;opacity:0.85;margin-bottom:8px;' },
        el('div', { style: 'font-size:0.7rem;' },
          el('span', { style: 'color:var(--mutedForeground);', text: 'Expenses Paid:' }),
          el('br', null),
          el('b', { style: 'color:var(--foreground);', text: formatMoney(paid) })
        ),
        el('div', { style: 'font-size:0.7rem;' },
          el('span', { style: 'color:var(--mutedForeground);', text: 'Expected Share:' }),
          el('br', null),
          el('b', { style: 'color:var(--foreground);', text: formatMoney(share) })
        ),
        el('div', { style: 'font-size:0.7rem;' },
          el('span', { style: 'color:var(--mutedForeground);', text: 'Expense Δ:' }),
          el('br', null),
          el('b', { style: `color:${opBal >= 0 ? 'var(--success)' : 'var(--error)'};`, text: `${opBal >= 0 ? '+' : ''}${formatMoney(opBal)}` })
        ),
        el('div', { style: 'font-size:0.7rem;' },
          el('span', { style: 'color:var(--mutedForeground);', text: 'Profit Balance:' }),
          el('br', null),
          el('b', { style: `color:${profitBal >= 0 ? 'var(--success)' : 'var(--error)'};`, text: `${profitBal >= 0 ? '+' : ''}${formatMoney(profitBal)}` })
        ),
        el('div', { style: 'font-size:0.7rem;grid-column:span 2;' },
          el('span', { style: 'color:var(--mutedForeground);', text: 'Net (Combined):' }),
          el('br', null),
          el('b', { style: `color:${actionColor};`, text: `${balanceSign}${formatMoney(bal)}` })
        )
      ),
      el('div', { style: `font-size:0.65rem; color:${actionColor}; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; background:var(--background-soft); padding:3px 6px; border-radius:4px; display:inline-block; border:1px solid var(--border);`, text: actionText })
    );
  });

  const p2pItems = (res.p2pSettlements && res.p2pSettlements.length > 0)
    ? res.p2pSettlements.map((s: any) =>
        el('div', { style: 'padding:12px;background:var(--glow-info);border-radius:12px;border:1px solid var(--info);margin-bottom:8px;box-shadow:0 2px 8px rgba(0,0,0,0.05);' },
          el('div', { style: 'font-size:0.875rem;display:flex;justify-content:space-between;align-items:center;' },
            el('span', { style: 'display:flex;align-items:center;gap:6px;' },
              el('b', { style: 'color:var(--foreground)', text: s.fromName }),
              el('span', { className: 'material-icons-round', style: 'font-size:1rem;color:var(--info);', text: 'arrow_forward' }),
              el('b', { style: 'color:var(--foreground)', text: s.toName })
            ),
            el('span', { style: 'font-family:var(--font-mono);font-weight:800;color:var(--info);', text: formatMoney(s.amount) })
          ),
          el('div', { style: 'font-size:0.65rem;text-transform:uppercase;letter-spacing:0.05em;color:var(--info);margin-top:4px;opacity:0.8;display:flex;justify-content:space-between;align-items:center;' },
            el('span', { text: 'Direct Peer Transfer' }),
            el('a', { href: '#', className: 'quick-settle-link', 'data-from': s.from, 'data-to': s.to, 'data-amount': String(s.amount), style: 'color:var(--info);text-decoration:underline;font-weight:700;', text: 'Record Settle Up' })
          )
        )
      )
    : [el('div', { style: 'padding:1rem;text-align:center;color:var(--mutedForeground);font-size:0.75rem;border:1px dashed var(--border);border-radius:12px;', text: 'No peer-to-peer transfers required. All operational expense shares are balanced.' })];

  const ledgerCards = Object.entries(res.profitBalances || {}).map(([memberId, balance]) => {
    const member = members.find(m => m.id === memberId);
    const name = member?.member_name || memberId.substring(0, 8);
    const ownership = member?.ownership_percentage || 0;
    const bal = balance as number;
    const share = (res.profitShares?.[memberId] || 0) as number;
    const withdrawn = (res.withdrawals?.[memberId] || 0) as number;

    const actionText = bal > 0.01 ? 'Business Owes Partner' : bal < -0.01 ? 'Partner Overwithdrew' : 'No Unpaid Profit';
    const actionColor = bal > 0.01 ? 'var(--success)' : bal < -0.01 ? 'var(--error)' : 'var(--mutedForeground)';
    const balanceSign = bal > 0.01 ? '+' : '';

    return el('div', { style: 'padding:12px;border:1px solid var(--border);border-radius:12px;background:var(--background);' },
      el('div', { style: 'display:flex;justify-content:space-between;font-size:0.875rem;margin-bottom:6px;font-weight:700;' },
        el('span', null, name, el('span', { style: 'font-weight:400;font-size:0.75rem;color:var(--mutedForeground);', text: `(${ownership}%)` })),
        el('span', { style: `font-family:var(--font-mono);font-weight:800;color:${actionColor}`, text: `${balanceSign}${formatMoney(bal)}` })
      ),
      el('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:12px;opacity:0.85;margin-bottom:6px;' },
        el('div', { style: 'font-size:0.7rem;' },
          el('span', { style: 'color:var(--mutedForeground);', text: 'Earned Profit Share:' }),
          el('br', null),
          el('b', { style: 'color:var(--foreground);', text: formatMoney(share) })
        ),
        el('div', { style: 'font-size:0.7rem;' },
          el('span', { style: 'color:var(--mutedForeground);', text: 'Withdrawn to Date:' }),
          el('br', null),
          el('b', { style: 'color:var(--foreground);', text: formatMoney(withdrawn) })
        )
      ),
      el('div', { style: `font-size:0.65rem; color:${actionColor}; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; background:var(--background-soft); padding:3px 6px; border-radius:4px; display:inline-block; border:1px solid var(--border);`, text: actionText })
    );
  });

  const operationalCard = el('div', { id: 'operational-settlement-card', className: 'stat-card', style: 'padding:1.5rem;margin-bottom:1.5rem;border:1px solid var(--border);border-radius:16px;' },
    el('h3', { style: 'font-size:1rem;font-weight:700;margin-bottom:0.5rem;display:flex;align-items:center;gap:8px;' },
      el('span', { className: 'material-icons-round', style: 'color:var(--info);', text: 'account_balance_wallet' }),
      'Net Settlement Position'
    ),
    el('p', { style: 'font-size:0.75rem; color:var(--mutedForeground); margin-bottom:1.25rem; line-height:1.4;', text: 'Combined balance: expense-sharing imbalance + profit earned vs withdrawals taken. Positive = owed by business; Negative = owes others.' }),
    el('div', { style: 'display:flex;flex-direction:column;gap:12px;margin-bottom:1.25rem;' }, ...balanceCards),
    el('div', { style: 'margin-top:1.5rem;padding-top:1.25rem;border-top:1px solid var(--border);' },
      el('h4', { style: 'font-size:0.75rem;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;margin-bottom:0.75rem;color:var(--mutedForeground);display:flex;align-items:center;gap:6px;' },
        el('span', { className: 'material-icons-round', style: 'font-size:1rem;color:var(--info);', text: 'swap_horiz' }),
        'Peer-to-Peer Direct Settlements'
      ),
      ...p2pItems
    )
  );

  const ledgerCard = el('div', { id: 'profit-withdrawal-ledger-card', className: 'stat-card', style: 'padding:1.5rem;border:1px solid var(--border);border-radius:16px;background:var(--background-soft);' },
    el('h3', { style: 'font-size:1rem;font-weight:700;margin-bottom:0.5rem;display:flex;align-items:center;gap:8px;' },
      el('span', { className: 'material-icons-round', style: 'color:var(--success);', text: 'trending_up' }),
      'Profit & Withdrawal Ledger'
    ),
    el('p', { style: 'font-size:0.75rem; color:var(--mutedForeground); margin-bottom:1.25rem; line-height:1.4;', text: 'Tracks accumulated profit earnings based on equity share minus any actual withdrawals or capital payout transactions.' }),
    el('div', { style: 'display:flex;flex-direction:column;gap:12px;' }, ...ledgerCards)
  );

  balancesEl.replaceChildren(operationalCard, ledgerCard);

  // Bind quick record settle up click event links
  balancesEl.querySelectorAll('.quick-settle-link').forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const l = e.currentTarget as HTMLElement;
      const from = l.getAttribute('data-from') || '';
      const to = l.getAttribute('data-to') || '';
      const amount = Number(l.getAttribute('data-amount') || 0);
      
      const form = document.getElementById('form-settle-p2p') as HTMLFormElement;
      if (!form) return;

      form.reset();
      openModal('modal-settle');

      const settleFromSelect = form.querySelector('#settleFromPartner') as HTMLSelectElement;
      const settleToSelect = form.querySelector('#settleToPartner') as HTMLSelectElement;
      const settleAmountInput = form.querySelector('#settleAmount') as HTMLInputElement;
      const settlePurposeSelect = form.querySelector('#settlePurpose') as HTMLSelectElement;
      
      if (settleFromSelect) settleFromSelect.value = from;
      if (settleToSelect) settleToSelect.value = to;
      if (settleAmountInput) settleAmountInput.value = amount.toFixed(2);
      if (settlePurposeSelect) settlePurposeSelect.value = 'p2p_reimbursement';
    });
  });
}

export async function loadSettlementSchedules() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  try {
    const schedules: Schedule[] = await api.get(`/v1/organizations/${organizationId}/settlement-schedules`);
    const container = document.getElementById('settlement-schedules-list');
    if (!container) return;
    if (schedules.length === 0) {
      container.replaceChildren(el('div', { className: 'empty-state', text: 'No settlement schedules configured.' }));
      return;
    }
    const scheduleCards = schedules.map(s => {
      const freqDetail = s.frequency === 'weekly' ? ` (${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][s.day_of_week || 0]})` :
                         s.frequency === 'monthly' || s.frequency === 'quarterly' ? ` (day ${s.day_of_month || 1})` : '';
      const runInfo = `Runs at ${s.run_time?.substring(0, 5)} · Next: ${s.next_run_at ? new Date(s.next_run_at).toLocaleString() : 'N/A'}`;
      const lastRun = s.last_run_at ? ` · Last: ${new Date(s.last_run_at).toLocaleString()}` : '';
      return el('div', { className: 'budget-card', 'data-id': s.id, style: 'margin-bottom:0.75rem;' },
        el('div', { className: 'budget-card-header' },
          el('div', {},
            el('div', { className: 'budget-card-name', style: 'text-transform:capitalize;', text: `${s.frequency}${freqDetail}` }),
            el('div', { style: 'font-size:0.75rem;color:var(--mutedForeground);', text: `${runInfo}${lastRun}` })
          ),
          el('div', { style: 'display:flex;align-items:center;gap:8px;' },
            el('span', { style: `font-size:0.625rem;letter-spacing:0.1em;text-transform:uppercase;padding:2px 8px;border:1px solid ${s.is_active ? 'var(--success)' : 'var(--border)'};color:${s.is_active ? 'var(--success)' : 'var(--mutedForeground)'}`, text: s.is_active ? 'Active' : 'Inactive' }),
            el('button', { className: 'icon-btn delete-schedule-btn', type: 'button', title: 'Delete', 'aria-label': 'Delete schedule' },
              el('span', { className: 'material-icons-round', text: 'delete' })
            )
          )
        )
      );
    });
    container.replaceChildren(...scheduleCards);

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
