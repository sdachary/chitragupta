import { state } from '../state';
import { api } from '../api';
import { formatMoney, errMsg } from '../utils';
import { el, showToast, setLoading } from '../ui-utils';
import { renderDashboard } from './dashboard';

interface TdsEntry {
  recipient_name?: string;
  section_code?: string;
  amount?: number;
  tds_rate?: number;
  tds_amount?: number;
  filing_period?: string;
  created_at?: string;
}

interface ReconIssue {
  severity?: string;
  type: string;
  message: string;
}

interface ReconResponse {
  healthy?: boolean;
  total?: number;
  issues?: ReconIssue[];
}

export async function downloadInvoice(txnId: string) {
  try {
    setLoading(true);
    const organizationId = localStorage.getItem('organizationId');
    const res = await api.getRaw(`/v1/organizations/${organizationId}/transactions/${txnId}/invoice`);
    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Invoice-${txnId}.pdf`;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    showToast('Invoice downloaded', 'success');
  } catch (err) {
    console.error('Failed to download invoice', err);
    showToast('Failed to download invoice', 'error');
  } finally {
    setLoading(false);
  }
}

export function applyGstSettings() {
  const taxComplianceNav = document.querySelector('[data-target="tax-compliance"]') as HTMLElement;
  const gstEnableToggleTrack = document.getElementById('gst-toggle-track');
  const gstEnableToggleThumb = document.getElementById('gst-toggle-thumb');
  const gstDetailsSection = document.getElementById('gst-details-section');
  const gstTxnFields = document.getElementById('gst-txn-fields');
  const gstEditTxnFields = document.getElementById('gst-edit-txn-fields');

  if (state.gstEnabled) {
    taxComplianceNav?.classList.add('active');
    gstEnableToggleTrack?.classList.add('active');
    gstEnableToggleThumb?.classList.add('active');
    if (gstDetailsSection) gstDetailsSection.style.display = 'block';
    if (gstTxnFields) gstTxnFields.style.display = 'grid';
    if (gstEditTxnFields) gstEditTxnFields.style.display = 'grid';

    const gstinInput = document.getElementById('gstin') as HTMLInputElement;
    const hsnInput = document.getElementById('default-hsn-sac') as HTMLInputElement;
    const rateInput = document.getElementById('default-gst-rate') as HTMLInputElement;

    if (gstinInput) gstinInput.value = state.gstin;
    if (hsnInput) hsnInput.value = state.defaultHsnSac;
    if (rateInput) rateInput.value = String(state.defaultGstRate);
  } else {
    gstEnableToggleTrack?.classList.remove('active');
    gstEnableToggleThumb?.classList.remove('active');
    if (gstDetailsSection) gstDetailsSection.style.display = 'none';
    if (gstTxnFields) gstTxnFields.style.display = 'none';
    if (gstEditTxnFields) gstEditTxnFields.style.display = 'none';
  }
  renderDashboard();
}

export function applySilentPartnerSettings() {
  const silentToggleTrack = document.getElementById('silent-partner-toggle-track');
  const silentToggleThumb = document.getElementById('silent-partner-toggle-thumb');

  if (state.silentPartnerEnabled) {
    silentToggleTrack?.classList.add('active');
    silentToggleThumb?.classList.add('active');
  } else {
    silentToggleTrack?.classList.remove('active');
    silentToggleThumb?.classList.remove('active');
  }

  // Trigger update on transaction form type radios to show/hide enhanced fields
  const checkedRadio = document.querySelector<HTMLInputElement>('input[name="txnType"]:checked');
  if (checkedRadio) {
    checkedRadio.dispatchEvent(new Event('change'));
  }
  const checkedEditRadio = document.querySelector<HTMLInputElement>('input[name="editTxnType"]:checked');
  if (checkedEditRadio) {
    checkedEditRadio.dispatchEvent(new Event('change'));
  }
}

export function applyShopSettings() {
  const shopToggleTrack = document.getElementById('shop-toggle-track');
  const shopToggleThumb = document.getElementById('shop-toggle-thumb');

  if (state.shopEnabled) {
    shopToggleTrack?.classList.add('active');
    shopToggleThumb?.classList.add('active');
  } else {
    shopToggleTrack?.classList.remove('active');
    shopToggleThumb?.classList.remove('active');
  }

  // Reload partner/shop dropdowns in forms
  document.dispatchEvent(new CustomEvent('shop-setting-changed'));
}

export function renderTaxSummary() {
  const taxableValue = state.transactions.filter(t => t.type === 'income' && t.gst_rate).reduce((acc, t) => acc + Number(t.amount), 0);
  const totalCgst = state.transactions.reduce((acc, t) => acc + Number(t.cgst_amount || 0), 0);
  const totalSgst = state.transactions.reduce((acc, t) => acc + Number(t.sgst_amount || 0), 0);
  const totalIgst = state.transactions.reduce((acc, t) => acc + Number(t.igst_amount || 0), 0);
  const totalTds = state.tdsTotal;

  const netTaxPayable = (totalCgst + totalSgst + totalIgst) - totalTds;

  const taxableEl = document.getElementById('tax-summary-taxable');
  const cgstEl = document.getElementById('tax-summary-cgst');
  const sgstEl = document.getElementById('tax-summary-sgst');
  const igstEl = document.getElementById('tax-summary-igst');
  const tdsEl = document.getElementById('tax-summary-tds');
  const netEl = document.getElementById('tax-summary-net-payable');

  if (taxableEl) taxableEl.textContent = formatMoney(taxableValue);
  if (cgstEl) cgstEl.textContent = formatMoney(totalCgst);
  if (sgstEl) sgstEl.textContent = formatMoney(totalSgst);
  if (igstEl) igstEl.textContent = formatMoney(totalIgst);
  if (tdsEl) tdsEl.textContent = formatMoney(totalTds);
  if (netEl) netEl.textContent = formatMoney(netTaxPayable);
}

export async function loadTdsEntries() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  try {
    const res = await api.get<{ tdsEntries?: TdsEntry[]; totalTds?: number }>(`/v1/organizations/${organizationId}/tds`);
    const entries = res.tdsEntries || [];
    state.tdsTotal = res.totalTds || 0;

    const tbody = document.getElementById('tds-entries-body');
    if (!tbody) return;

    if (entries.length === 0) {
      tbody.replaceChildren(el('tr', null, el('td', { colspan: '7', className: 'empty-state', text: 'No TDS entries yet.' })));
      return;
    }

    tbody.replaceChildren(...entries.map((t) => el('tr', null,
      el('td', { text: t.recipient_name || '-' }),
      el('td', null, el('span', { className: 'badge badge-section', text: t.section_code || '-' })),
      el('td', { text: formatMoney(Number(t.amount)) }),
      el('td', { text: `${t.tds_rate}%` }),
      el('td', { text: formatMoney(Number(t.tds_amount)) }),
      el('td', { text: t.filing_period || '-' }),
      el('td', { text: t.created_at ? new Date(t.created_at).toLocaleDateString() : '-' })
    )));
    renderTaxSummary();
  } catch (err) {
    console.error('Failed to load TDS entries:', err);
  }
}

export async function runReconciliation() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  try {
    setLoading(true);
    const res = await api.get<ReconResponse>(`/v1/organizations/${organizationId}/reconciliation`);
    const container = document.getElementById('reconciliation-results');
    if (!container) return;

    container.style.display = 'block';

    if (res.healthy) {
      container.replaceChildren(el('div', { className: 'recon-healthy' },
        el('span', { className: 'material-icons-round', style: 'font-size:2rem;display:block;margin-bottom:0.5rem;', text: 'check_circle' }),
        'All checks passed — your books are healthy.'
      ));
      return;
    }

    container.replaceChildren(
      el('div', { style: 'margin-bottom:1rem;font-size:0.875rem;font-weight:600;', text: `Found ${res.total} issue(s)` }),
      ...(res.issues || []).map((issue) => el('div', { className: `recon-issue recon-${issue.severity}` },
        el('span', { className: `recon-severity ${issue.severity}`, text: issue.severity }),
        el('div', null,
          el('div', { style: 'font-weight:600;text-transform:capitalize;margin-bottom:2px;', text: issue.type.replace(/_/g, ' ') }),
          el('div', { style: 'color:var(--mutedForeground);', text: issue.message })
        )
      ))
    );
    showToast('Reconciliation complete', 'success');
  } catch (err) {
    console.error('Reconciliation check failed', err);
    showToast('Reconciliation check failed', 'error');
  } finally {
    setLoading(false);
  }
}

export function calculateAndDisplayGst(amountId: string, rateId: string, cgstId: string, sgstId: string, igstId: string) {
  const amount = Number((document.getElementById(amountId) as HTMLInputElement)?.value || 0);
  const rate = Number((document.getElementById(rateId) as HTMLInputElement)?.value || 0);
  
  const totalGst = (amount * rate) / 100;
  const halfGst = totalGst / 2;

  const cgstInput = document.getElementById(cgstId) as HTMLInputElement;
  const sgstInput = document.getElementById(sgstId) as HTMLInputElement;
  const igstInput = document.getElementById(igstId) as HTMLInputElement;

  if (cgstInput) cgstInput.value = halfGst.toFixed(2);
  if (sgstInput) sgstInput.value = halfGst.toFixed(2);
  if (igstInput) igstInput.value = '0.00';
}

/** Registers the GST enable/disable toggle listener. */
function registerGstToggleListener(): void {
  document.getElementById('gst-toggle-track')?.addEventListener('click', async () => {
    state.gstEnabled = !state.gstEnabled;
    localStorage.setItem('gstEnabled', String(state.gstEnabled));
    applyGstSettings();
    showToast(`GST Compliance ${state.gstEnabled ? 'Enabled' : 'Disabled'}`, 'success');
  });
}

/** Registers the GST settings save button listener. */
function registerGstSaveListener(): void {
  document.getElementById('save-gst-settings-btn')?.addEventListener('click', async () => {
    const gstin = (document.getElementById('gstin') as HTMLInputElement).value;
    const hsn = (document.getElementById('default-hsn-sac') as HTMLInputElement).value;
    const rate = (document.getElementById('default-gst-rate') as HTMLInputElement).value;

    state.gstin = gstin;
    state.defaultHsnSac = hsn;
    state.defaultGstRate = Number(rate);

    localStorage.setItem('gstin', gstin);
    localStorage.setItem('defaultHsnSac', hsn);
    localStorage.setItem('defaultGstRate', rate);

    // Save to server
    try {
      const orgId = localStorage.getItem('organizationId');
      if (orgId) {
        await api.put(`/v1/organizations/${orgId}/gst-config`, {
          gstin: gstin || null,
          default_hsn_sac: hsn || null,
          default_gst_rate: Number(rate) || null
        });
      }
    } catch (e) {
      console.warn('Failed to save GST config to server:', e);
    }

    showToast('GST Settings saved', 'success');
    renderTaxSummary();
  });
}

/** Registers the silent partner enable/disable toggle listener. */
function registerSilentPartnerToggleListener(): void {
  document.getElementById('silent-partner-enable-toggle')?.addEventListener('click', async () => {
    const newValue = !state.silentPartnerEnabled;
    const organizationId = localStorage.getItem('organizationId');
    if (!organizationId) return;

    try {
      setLoading(true);
      
      // Update on server
      await api.put(`/v1/organizations/${organizationId}`, {
        silent_partner_enabled: newValue
      });

      state.silentPartnerEnabled = newValue;
      localStorage.setItem('silentPartnerEnabled', String(newValue));
      applySilentPartnerSettings();
      showToast(`Silent Partner mode ${newValue ? 'Enabled' : 'Disabled'}`, 'success');
    } catch (e) {
      console.error('Failed to save silent partner setting to server:', e);
      showToast('Failed to save setting to server: ' + errMsg(e), 'error');
    } finally {
      setLoading(false);
    }
  });
}

/** Registers the shop enable/disable toggle listener. */
function registerShopToggleListener(): void {
  document.getElementById('shop-enable-toggle')?.addEventListener('click', async () => {
    const newValue = !state.shopEnabled;
    const organizationId = localStorage.getItem('organizationId');
    if (!organizationId) return;

    try {
      setLoading(true);
      
      // Update on server
      await api.put(`/v1/organizations/${organizationId}`, {
        shop_enabled: newValue
      });

      state.shopEnabled = newValue;
      localStorage.setItem('shopEnabled', String(newValue));
      applyShopSettings();
      showToast(`Shop option ${newValue ? 'Enabled' : 'Disabled'}`, 'success');
    } catch (e) {
      console.error('Failed to save shop setting to server:', e);
      showToast('Failed to save setting to server: ' + errMsg(e), 'error');
    } finally {
      setLoading(false);
    }
  });
}

/** Registers the reconciliation run button listener. */
function registerReconciliationListener(): void {
  document.getElementById('run-reconciliation-btn')?.addEventListener('click', runReconciliation);
}

/** Registers the TDS add button listener. */
function registerTdsAddListener(): void {
  document.getElementById('add-tds-btn')?.addEventListener('click', () => {
    // Logic for adding TDS entry would go here
    showToast('TDS entry added (simulated)', 'info');
  });
}

/** Initializes GSTR year select dropdowns. */
function initGstrYearSelects(): void {
  const gstrYearSelects = document.querySelectorAll('.gstr-year-select');
  const currentYear = new Date().getFullYear();
  gstrYearSelects.forEach(sel => {
    for (let y = currentYear; y >= currentYear - 5; y--) {
      const opt = document.createElement('option');
      opt.value = String(y);
      opt.textContent = String(y);
      if (y === currentYear) opt.selected = true;
      sel.appendChild(opt);
    }
  });
}

export function initComplianceListeners() {
  registerGstToggleListener();
  registerGstSaveListener();
  registerSilentPartnerToggleListener();
  registerShopToggleListener();
  registerReconciliationListener();
  registerTdsAddListener();
  initGstrYearSelects();
}