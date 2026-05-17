import { api } from '../api';
import { showToast, setLoading } from '../ui-utils';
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
  const upgradeBtn = document.getElementById('sub-upgrade-btn');
  upgradeBtn?.addEventListener('click', async () => {
    const upgradeSection = document.getElementById('sub-upgrade-section');
    if (!upgradeSection) return;

    const visible = upgradeSection.style.display !== 'none';
    upgradeSection.style.display = visible ? 'none' : 'block';

    if (!visible) {
      try {
        const orgId = new URLSearchParams(window.location.search).get('org_id') || localStorage.getItem('organizationId');
        const res: any = await api.get(`/v1/organizations/${orgId}/subscription`);
        const container = document.getElementById('sub-plan-cards');
        if (!container) return;

        container.innerHTML = (res.plans || [])
          .filter((p: any) => p.tier !== res.tier)
          .map((p: any) => `
            <div style="border:1px solid var(--border);border-radius:8px;padding:1.25rem;display:flex;flex-direction:column;gap:0.75rem;">
              <div style="font-weight:700;font-size:1.125rem;">${p.name}</div>
              <div style="font-size:0.75rem;color:var(--mutedForeground);">
                ${p.maxTransactions === -1 ? 'Unlimited' : p.maxTransactions} transactions · ${p.maxMembers === -1 ? 'Unlimited' : p.maxMembers} members
              </div>
              <ul style="list-style:none;padding:0;margin:0;font-size:0.8125rem;">
                ${(p.features || []).map((f: string) => `<li style="padding:2px 0;">✓ ${f}</li>`).join('')}
              </ul>
              <button class="btn btn-primary sub-confirm-upgrade" data-tier="${p.tier}" style="margin-top:auto;">
                Upgrade to ${p.name}
              </button>
            </div>
          `).join('');

        container.querySelectorAll('.sub-confirm-upgrade').forEach(btn => {
          btn.addEventListener('click', async () => {
            const tier = (btn as HTMLElement).dataset.tier;
            try {
              await api.post(`/v1/organizations/${orgId}/subscription/upgrade`, { tier });
              showToast(`Upgraded to ${tier} successfully!`, 'success');
              upgradeSection.style.display = 'none';
              loadSubscriptionInfo();
            } catch (err: any) {
              showToast(err.message || 'Upgrade failed', 'error');
            }
          });
        });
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
    const code = prompt('Enter your authenticator code to disable 2FA:');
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
}
