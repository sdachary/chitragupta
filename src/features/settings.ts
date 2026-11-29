import { api } from '../api';
import { el, showToast, setLoading, showPromptDialog } from '../ui-utils';
import { generateQRSVG, errMsg } from '../utils';

// "FREE" is the internal key for the trial tier. Showing a customer the word
// FREE when the trial is 14 days reads as unlimited, which is the opposite of
// what plan_limits enforces on them.
const TIER_LABELS: Record<string, string> = { FREE: 'Trial', PAID: 'Paid' };

interface PlanPrice { tier: string; billing_cycle: string; price: number }
interface PlanCard {
  tier: string; name: string; maxTransactionsPerDay?: number; maxMembers?: number;
  features?: string[];
}
interface SubscriptionInfo {
  tier: string;
  usage?: { transactions?: number; members?: number };
  limits?: { transactions?: number; members?: number };
  pricing?: PlanPrice[];
  plans?: PlanCard[];
}

interface ScheduledReport {
  id: string;
  report_type: string;
  frequency?: string;
  format?: string;
  is_active?: boolean;
  last_generated_at?: string;
}

export async function check2FAStatus() {
  try {
    const res = await api.get<{ enabled?: boolean }>('/v1/auth/2fa/status');
    const statusText = document.getElementById('tfa-status-text');
    const setupBtn = document.getElementById('tfa-setup-btn');
    const disableBtn = document.getElementById('tfa-disable-btn');
    const setupSection = document.getElementById('tfa-setup-section');
    if (res.enabled) {
      if (statusText) statusText.textContent = '✅ Two-factor authentication is enabled';
      if (setupBtn) setupBtn.style.display = 'none';
      if (disableBtn) disableBtn.style.display = 'inline-flex';
      if (setupSection) setupSection.style.display = 'none';
    } else {
      if (statusText) statusText.textContent = '❌ Two-factor authentication is not enabled';
      if (setupBtn) setupBtn.style.display = 'inline-flex';
      if (disableBtn) disableBtn.style.display = 'none';
      if (setupSection) setupSection.style.display = 'none';
    }
  } catch {
    const statusText = document.getElementById('tfa-status-text');
    if (statusText) statusText.textContent = 'Unable to check 2FA status';
  }
}

export async function loadSubscriptionInfo() {
  try {
    const orgId = new URLSearchParams(window.location.search).get('org_id') || localStorage.getItem('organizationId');
    if (!orgId) return;

    const res = await api.get<SubscriptionInfo>(`/v1/organizations/${orgId}/subscription`);

    const tierDisplay = document.getElementById('sub-tier-display');
    if (tierDisplay) {
      tierDisplay.textContent = TIER_LABELS[res.tier] || res.tier;
      const colors: Record<string, string> = { FREE: '#6b7280', PAID: '#D97706' };
      tierDisplay.style.color = colors[res.tier] || '#6b7280';
    }

    const txDisplay = document.getElementById('sub-usage-transactions');
    if (txDisplay) {
      const txLimit = res.limits?.transactions === -1 ? '∞' : res.limits?.transactions;
      txDisplay.textContent = `${res.usage?.transactions || 0} / ${txLimit}`;
    }

    const memberDisplay = document.getElementById('sub-usage-members');
    if (memberDisplay) {
      const memberLimit = res.limits?.members === -1 ? '∞' : res.limits?.members;
      memberDisplay.textContent = `${res.usage?.members || 0} / ${memberLimit}`;
    }

    const upgradeBtn = document.getElementById('sub-upgrade-btn');
    if (upgradeBtn && res.tier !== 'PAID') {
      upgradeBtn.style.display = 'inline-flex';
      upgradeBtn.textContent = 'Upgrade to Paid';
    }
  } catch {
    const tierDisplay = document.getElementById('sub-tier-display');
    if (tierDisplay) tierDisplay.textContent = 'Unable to load';
  }
}

/** Toggles the active billing cycle button styles. */
function setBillingCycleButtonStyles(cycle: 'monthly' | 'annual'): void {
  const monthlyBtn = document.getElementById('sub-billing-monthly');
  const annualBtn = document.getElementById('sub-billing-annual');
  if (monthlyBtn) { monthlyBtn.style.background = cycle === 'monthly' ? 'var(--primary)' : 'transparent'; monthlyBtn.style.color = cycle === 'monthly' ? '#fff' : 'var(--foreground)'; }
  if (annualBtn) { annualBtn.style.background = cycle === 'annual' ? 'var(--primary)' : 'transparent'; annualBtn.style.color = cycle === 'annual' ? '#fff' : 'var(--foreground)'; }
}

/** Renders the subscription plan cards for upgrade/downgrade. */
async function renderPlanCards(currentBillingCycle: 'monthly' | 'annual'): Promise<void> {
  const container = document.getElementById('sub-plan-cards');
  if (!container) return;
  const orgId = new URLSearchParams(window.location.search).get('org_id') || localStorage.getItem('organizationId');
  if (!orgId) return;

  const res = await api.get<SubscriptionInfo>(`/v1/organizations/${orgId}/subscription`);
  const pricing = res.pricing || [];
  const plans = res.plans || [];

  const cyclePrice = (tier: string): number => {
    const p = pricing.find((x) => x.tier === tier && x.billing_cycle === currentBillingCycle);
    return p ? Number(p.price) : 0;
  };

  container.replaceChildren(...plans
    .filter((p) => p.tier !== res.tier)
    .map((p) => {
      const price = cyclePrice(p.tier);
      const periodLabel = currentBillingCycle === 'monthly' ? '/mo' : '/yr';
      const priceNode = price === 0
        ? el('div', { style: 'font-size:1.5rem;font-weight:700;color:var(--primary);', text: 'Free' })
        : el('div', { style: 'font-size:1.5rem;font-weight:700;color:var(--primary);' },
            `₹${price.toLocaleString('en-IN')}`,
            el('span', { style: 'font-size:0.75rem;font-weight:400;color:var(--mutedForeground);', text: periodLabel })
          );
      return el('div', { style: 'border:1px solid var(--border);border-radius:8px;padding:1.25rem;display:flex;flex-direction:column;gap:0.75rem;' },
        el('div', { style: 'font-weight:700;font-size:1.125rem;', text: p.name }),
        priceNode,
        el('div', { style: 'font-size:0.75rem;color:var(--mutedForeground);', text: `${p.maxTransactionsPerDay === -1 ? 'Unlimited' : `${p.maxTransactionsPerDay}/day`} transactions · ${p.maxMembers === -1 ? 'Unlimited' : p.maxMembers} members` }),
        el('ul', { style: 'list-style:none;padding:0;margin:0;font-size:0.8125rem;' },
          ...(p.features || []).map((f: string) => el('li', { style: 'padding:2px 0;', text: `✓ ${f}` }))
        ),
        el('button', { className: 'btn btn-primary sub-confirm-upgrade', type: 'button', 'data-tier': p.tier, style: 'margin-top:auto;', text: `${price === 0 ? 'Downgrade to ' : 'Upgrade to '}${p.name}` })
      );
    }));

  container.querySelectorAll('.sub-confirm-upgrade').forEach(btn => {
    btn.addEventListener('click', async () => {
      const tier = (btn as HTMLElement).dataset.tier;
      const paymentRef = (document.getElementById('sub-payment-ref') as HTMLInputElement | null)?.value.trim() || '';
      try {
        const res = await api.post(`/v1/organizations/${orgId}/subscription/upgrade`, { tier, billing_cycle: currentBillingCycle, ...(paymentRef ? { payment_ref: paymentRef } : {}) }) as { message?: string };
        showToast(res.message || `Upgraded to ${TIER_LABELS[tier as string] || tier} successfully!`, 'success');
        const upgradeSection = document.getElementById('sub-upgrade-section');
        if (upgradeSection) upgradeSection.style.display = 'none';
        loadSubscriptionInfo();
      } catch (err) {
        showToast(errMsg(err), 'error');
      }
    });
  });
}

/** Initializes the subscription billing cycle toggle and plan card listeners. */
export function initSubscriptionListeners() {
  let currentBillingCycle: 'monthly' | 'annual' = 'monthly';

  setBillingCycleButtonStyles(currentBillingCycle);

  document.getElementById('sub-billing-monthly')?.addEventListener('click', () => {
    currentBillingCycle = 'monthly';
    setBillingCycleButtonStyles(currentBillingCycle);
    renderPlanCards(currentBillingCycle);
  });

  document.getElementById('sub-billing-annual')?.addEventListener('click', () => {
    currentBillingCycle = 'annual';
    setBillingCycleButtonStyles(currentBillingCycle);
    renderPlanCards(currentBillingCycle);
  });

  const upgradeBtn = document.getElementById('sub-upgrade-btn');
  upgradeBtn?.addEventListener('click', async () => {
    const upgradeSection = document.getElementById('sub-upgrade-section');
    if (!upgradeSection) return;

    const visible = upgradeSection.style.display !== 'none';
    upgradeSection.style.display = visible ? 'none' : 'block';

    if (!visible) {
      try {
        await renderPlanCards(currentBillingCycle);
      } catch {
        showToast('Failed to load plans', 'error');
      }
    }
  });
}

async function submit2FACode(endpoint: string, code: string, successMessage: string, errorMessage: string) {
  try {
    setLoading(true);
    await api.post(endpoint, { code });
    showToast(successMessage, 'success');
    check2FAStatus();
  } catch (err) {
    showToast(errMsg(err) || errorMessage, 'error');
  } finally {
    setLoading(false);
  }
}

/** Registers the 2FA setup button listener. */
function register2faSetupListener(): void {
  document.getElementById('tfa-setup-btn')?.addEventListener('click', async () => {
    try {
      setLoading(true);
      const res = await api.post<{ secret?: string; otpauth_url?: string }>('/v1/auth/2fa/setup', {});
      const secretText = document.getElementById('tfa-secret-text');
      const qrContainer = document.getElementById('tfa-qr-code');
      const setupSection = document.getElementById('tfa-setup-section');
      if (secretText) secretText.textContent = `Secret: ${res.secret}`;
      if (qrContainer) qrContainer.replaceChildren(generateQRSVG(res.otpauth_url || ''));
      if (setupSection) setupSection.style.display = 'block';
      const setupBtn = document.getElementById('tfa-setup-btn');
      if (setupBtn) setupBtn.style.display = 'none';
    } catch (err) {
      showToast(errMsg(err), 'error');
    } finally {
      setLoading(false);
    }
  });
}

/** Registers the 2FA verify button listener. */
function register2faVerifyListener(): void {
  document.getElementById('tfa-verify-btn')?.addEventListener('click', async () => {
    const code = (document.getElementById('tfa-verify-code') as HTMLInputElement).value;
    if (!code || code.length !== 6) { showToast('Enter a valid 6-digit code', 'error'); return; }
    await submit2FACode('/v1/auth/2fa/verify', code, '2FA enabled successfully', 'Verification failed');
  });
}

/** Registers the 2FA disable button listener. */
function register2faDisableListener(): void {
  document.getElementById('tfa-disable-btn')?.addEventListener('click', async () => {
    const result = await showPromptDialog({
      title: 'Disable 2FA',
      fields: [{ label: 'Authenticator code', name: 'code', required: true, placeholder: '6-digit code' }],
    });
    const code = result?.code;
    if (!code || code.length !== 6) { showToast('Invalid code', 'error'); return; }
    await submit2FACode('/v1/auth/2fa/disable', code, '2FA disabled', 'Failed to disable 2FA');
  });
}

/** Registers the export data button listener. */
function registerExportDataListener(): void {
  document.getElementById('export-my-data-btn')?.addEventListener('click', async () => {
    try {
      setLoading(true);
      const data = await api.get<unknown>('/v1/users/me/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `chitragupta-export-${new Date().toISOString().split('T')[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Data exported successfully', 'success');
    } catch (err) {
      showToast('Export failed: ' + errMsg(err), 'error');
    } finally {
      setLoading(false);
    }
  });
}

/** Registers the delete account button listener. */
function registerDeleteAccountListener(): void {
  document.getElementById('delete-my-account-btn')?.addEventListener('click', async () => {
    window.location.href = '/privacy-settings.html';
  });
}

export function initSettingsListeners() {
  register2faSetupListener();
  register2faVerifyListener();
  register2faDisableListener();
  registerExportDataListener();
  registerDeleteAccountListener();
}

export async function initScheduledReports() {
  const list = document.getElementById('scheduled-reports-list');
  const form = document.getElementById('new-report-form') as HTMLFormElement;
  if (!list) return;
  const listEl = list;

  async function load() {
    const { scheduled } = await api.get<{ scheduled?: ScheduledReport[] }>('/v1/organizations/current/scheduled-reports');
    const items = (scheduled || []).map((s) => el('div', { className: 'report-item', 'data-id': s.id },
      el('span', { className: 'report-type', text: s.report_type.toUpperCase() }),
      el('span', { className: 'report-freq', text: s.frequency }),
      el('span', { className: 'report-format', text: s.format }),
      el('span', { className: `report-status ${s.is_active ? 'active' : 'inactive'}`, text: s.is_active ? 'Active' : 'Disabled' }),
      el('span', { className: 'report-last', text: s.last_generated_at ? new Date(s.last_generated_at).toLocaleDateString() : 'Never' }),
      el('button', { className: 'btn-sm toggle-btn', type: 'button', 'data-id': s.id, 'data-active': s.is_active, text: s.is_active ? 'Disable' : 'Enable' }),
      el('button', { className: 'btn-sm delete-btn', type: 'button', 'data-id': s.id, text: 'Delete' })
    ));
    if (items.length) listEl.replaceChildren(...items);
    else listEl.replaceChildren(el('p', { text: 'No scheduled reports' }));

    listEl.querySelectorAll('.toggle-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = (btn as HTMLElement).dataset.id!;
        const active = (btn as HTMLElement).dataset.active === 'true';
        await api.patch(`/v1/organizations/current/scheduled-reports/${id}`, { is_active: !active });
        load();
      });
    });
    listEl.querySelectorAll('.delete-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this scheduled report?')) return;
        await api.delete(`/v1/organizations/current/scheduled-reports/${(btn as HTMLElement).dataset.id}`);
        load();
      });
    });
  }

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const report_type = fd.get('report_type') as string;
    const frequency = fd.get('frequency') as string;
    const format = fd.get('format') as string;
    const emailRaw = fd.get('email_to');
    const email_to = (typeof emailRaw === 'string' ? emailRaw : '').split(',').map(e => e.trim()).filter(Boolean);
    await api.post('/v1/organizations/current/scheduled-reports', { report_type, frequency, format, email_to });
    form.reset();
    load();
    showToast('Scheduled report created', 'success');
  });

  load();
}