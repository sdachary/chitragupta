import { api } from '../api';
import { showToast, setLoading } from '../ui-utils';
import { showPromptDialog } from '../ui-utils';
import { generateQRSVG } from '../utils';

export async function check2FAStatus() {
  try {
    const res: any = await api.get('/v1/auth/2fa/status');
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

    const res: any = await api.get(`/v1/organizations/${orgId}/subscription`);

    const tierDisplay = document.getElementById('sub-tier-display');
    if (tierDisplay) {
      tierDisplay.textContent = res.tier;
      const colors: Record<string, string> = { FREE: '#6b7280', STARTER: '#f59e0b', PRO: '#6366f1' };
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
    if (upgradeBtn && res.tier !== 'PRO') {
      upgradeBtn.style.display = 'inline-flex';
      upgradeBtn.textContent = res.tier === 'FREE' ? 'Upgrade to Starter' : 'Upgrade to Pro';
    }
  } catch {
    const tierDisplay = document.getElementById('sub-tier-display');
    if (tierDisplay) tierDisplay.textContent = 'Unable to load';
  }
}

export function initSubscriptionListeners() {
  let currentBillingCycle: 'monthly' | 'annual' = 'monthly'

  const monthlyBtn = document.getElementById('sub-billing-monthly')
  const annualBtn = document.getElementById('sub-billing-annual')
  if (monthlyBtn) { monthlyBtn.style.background = 'var(--primary)'; monthlyBtn.style.color = '#fff' }
  if (annualBtn) { annualBtn.style.background = 'transparent'; annualBtn.style.color = 'var(--foreground)' }

  document.getElementById('sub-billing-monthly')?.addEventListener('click', () => {
    currentBillingCycle = 'monthly'
    const monthly = document.getElementById('sub-billing-monthly')
    const annual = document.getElementById('sub-billing-annual')
    if (monthly) { monthly.style.background = 'var(--primary)'; monthly.style.color = '#fff' }
    if (annual) { annual.style.background = 'transparent'; annual.style.color = 'var(--foreground)' }
    renderPlanCards()
  })

  document.getElementById('sub-billing-annual')?.addEventListener('click', () => {
    currentBillingCycle = 'annual'
    const monthly = document.getElementById('sub-billing-monthly')
    const annual = document.getElementById('sub-billing-annual')
    if (annual) { annual.style.background = 'var(--primary)'; annual.style.color = '#fff' }
    if (monthly) { monthly.style.background = 'transparent'; monthly.style.color = 'var(--foreground)' }
    renderPlanCards()
  })

  async function renderPlanCards() {
    const container = document.getElementById('sub-plan-cards')
    if (!container) return
    const orgId = new URLSearchParams(window.location.search).get('org_id') || localStorage.getItem('organizationId')
    if (!orgId) return

    const res: any = await api.get(`/v1/organizations/${orgId}/subscription`)
    const pricing = res.pricing || []
    const plans = res.plans || []

    const cyclePrice = (tier: string) => {
      const p = pricing.find((x: any) => x.tier === tier && x.billing_cycle === currentBillingCycle)
      return p ? Number(p.price) : 0
    }

    container.innerHTML = plans
      .filter((p: any) => p.tier !== res.tier)
      .map((p: any) => {
        const price = cyclePrice(p.tier)
        const periodLabel = currentBillingCycle === 'monthly' ? '/mo' : '/yr'
        return `
          <div style="border:1px solid var(--border);border-radius:8px;padding:1.25rem;display:flex;flex-direction:column;gap:0.75rem;">
            <div style="font-weight:700;font-size:1.125rem;">${p.name}</div>
            <div style="font-size:1.5rem;font-weight:700;color:var(--primary);">
              ${price === 0 ? 'Free' : `₹${price.toLocaleString('en-IN')}<span style="font-size:0.75rem;font-weight:400;color:var(--mutedForeground);">${periodLabel}</span>`}
            </div>
            <div style="font-size:0.75rem;color:var(--mutedForeground);">
              ${p.maxTransactions === -1 ? 'Unlimited' : p.maxTransactions} transactions · ${p.maxMembers === -1 ? 'Unlimited' : p.maxMembers} members
            </div>
            <ul style="list-style:none;padding:0;margin:0;font-size:0.8125rem;">
              ${(p.features || []).map((f: string) => `<li style="padding:2px 0;">✓ ${f}</li>`).join('')}
            </ul>
            <button class="btn btn-primary sub-confirm-upgrade" data-tier="${p.tier}" style="margin-top:auto;">
              ${price === 0 ? 'Downgrade to ' + p.name : 'Upgrade to ' + p.name}
            </button>
          </div>
        `
      }).join('')

    container.querySelectorAll('.sub-confirm-upgrade').forEach(btn => {
      btn.addEventListener('click', async () => {
        const tier = (btn as HTMLElement).dataset.tier
        try {
          await api.post(`/v1/organizations/${orgId}/subscription/upgrade`, { tier })
          showToast(`Upgraded to ${tier} successfully!`, 'success')
          const upgradeSection = document.getElementById('sub-upgrade-section')
          if (upgradeSection) upgradeSection.style.display = 'none'
          loadSubscriptionInfo()
        } catch (err: any) {
          showToast(err.message || 'Upgrade failed', 'error')
        }
      })
    })
  }

  const upgradeBtn = document.getElementById('sub-upgrade-btn');
  upgradeBtn?.addEventListener('click', async () => {
    const upgradeSection = document.getElementById('sub-upgrade-section');
    if (!upgradeSection) return;

    const visible = upgradeSection.style.display !== 'none';
    upgradeSection.style.display = visible ? 'none' : 'block';

    if (!visible) {
      try {
        await renderPlanCards()
      } catch {
        showToast('Failed to load plans', 'error');
      }
    }
  });
}

export function initSettingsListeners() {
  // 2FA Setup button
  document.getElementById('tfa-setup-btn')?.addEventListener('click', async () => {
    try {
      setLoading(true);
      const res: any = await api.post('/v1/auth/2fa/setup', {});
      const secretText = document.getElementById('tfa-secret-text');
      const qrContainer = document.getElementById('tfa-qr-code');
      const setupSection = document.getElementById('tfa-setup-section');
      if (secretText) secretText.textContent = `Secret: ${res.secret}`;
      if (qrContainer) qrContainer.innerHTML = generateQRSVG(res.otpauth_url);
      if (setupSection) setupSection.style.display = 'block';
      const setupBtn = document.getElementById('tfa-setup-btn');
      if (setupBtn) setupBtn.style.display = 'none';
    } catch (err: any) {
      showToast(err.message || 'Failed to setup 2FA', 'error');
    } finally {
      setLoading(false);
    }
  });

  // 2FA Verify button
  document.getElementById('tfa-verify-btn')?.addEventListener('click', async () => {
    const code = (document.getElementById('tfa-verify-code') as HTMLInputElement).value;
    if (!code || code.length !== 6) { showToast('Enter a valid 6-digit code', 'error'); return; }
    try {
      setLoading(true);
      await api.post('/v1/auth/2fa/verify', { code });
      showToast('2FA enabled successfully', 'success');
      check2FAStatus();
    } catch (err: any) {
      showToast(err.message || 'Verification failed', 'error');
    } finally {
      setLoading(false);
    }
  });

  // 2FA Disable button
  document.getElementById('tfa-disable-btn')?.addEventListener('click', async () => {
    const result = await showPromptDialog({
      title: 'Disable 2FA',
      fields: [{ label: 'Authenticator code', name: 'code', required: true, placeholder: '6-digit code' }],
    });
    const code = result?.code;
    if (!code || code.length !== 6) { showToast('Invalid code', 'error'); return; }
    try {
      setLoading(true);
      await api.post('/v1/auth/2fa/disable', { code });
      showToast('2FA disabled', 'success');
      check2FAStatus();
    } catch (err: any) {
      showToast(err.message || 'Failed to disable 2FA', 'error');
    } finally {
      setLoading(false);
    }
  });

  // GDPR / Privacy actions
  document.getElementById('export-my-data-btn')?.addEventListener('click', async () => {
    try {
      setLoading(true);
      const data: any = await api.get('/v1/users/me/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `chitragupta-export-${new Date().toISOString().split('T')[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Data exported successfully', 'success');
    } catch (err: any) {
      showToast('Export failed: ' + (err.error || err.message || err), 'error');
    } finally {
      setLoading(false);
    }
  });

  document.getElementById('delete-my-account-btn')?.addEventListener('click', async () => {
    const confirmed = confirm(
      'Are you sure you want to delete your account?\n\n' +
      'This will:\n' +
      '- Remove your access from all organizations\n' +
      '- Anonymize your personal data\n' +
      '- Irreversibly erase your account\n\n' +
      'Transaction records will be preserved (anonymized).\n' +
      'This action cannot be undone.'
    );
    if (!confirmed) return;

    try {
      setLoading(true);
      await api.delete('/v1/users/me');
      showToast('Account deleted. Redirecting...', 'success');
      setTimeout(() => { window.location.href = '/login.html'; }, 2000);
    } catch (err: any) {
      showToast('Deletion failed: ' + (err.error || err.message || err), 'error');
    } finally {
      setLoading(false);
    }
  });
}

export async function initScheduledReports() {
  const list = document.getElementById('scheduled-reports-list');
  const form = document.getElementById('new-report-form') as HTMLFormElement;
  if (!list) return;
  const listEl = list;

  async function load() {
    const { scheduled }: any = await api.get('/v1/organizations/current/scheduled-reports');
    listEl.innerHTML = (scheduled || []).map((s: any) => `
      <div class="report-item" data-id="${s.id}">
        <span class="report-type">${s.report_type.toUpperCase()}</span>
        <span class="report-freq">${s.frequency}</span>
        <span class="report-format">${s.format}</span>
        <span class="report-status ${s.is_active ? 'active' : 'inactive'}">${s.is_active ? 'Active' : 'Disabled'}</span>
        <span class="report-last">${s.last_generated_at ? new Date(s.last_generated_at).toLocaleDateString() : 'Never'}</span>
        <button class="btn-sm toggle-btn" data-id="${s.id}" data-active="${s.is_active}">${s.is_active ? 'Disable' : 'Enable'}</button>
        <button class="btn-sm delete-btn" data-id="${s.id}">Delete</button>
      </div>
    `).join('') || '<p>No scheduled reports</p>';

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
    const email_to = (fd.get('email_to') as string).split(',').map(e => e.trim()).filter(Boolean);
    await api.post('/v1/organizations/current/scheduled-reports', { report_type, frequency, format, email_to });
    form.reset();
    load();
    showToast('Scheduled report created', 'success');
  });

  load();
}
