import { api } from '../api';
import { showToast } from '../ui-utils';

let consentVersion: number | null = null;
let userConsents: Record<string, any> = {};
const consentFeatures: string[] = [
  'profile_storage',
  'financial_tracking',
  'partner_data',
  'ai_processing',
  'email_updates',
  'marketing',
];

// Load current consent state from API
async function loadConsents() {
  try {
    const res = await api.get('/dpdp/consent');
    consentVersion = res.version?.version || null;
    userConsents = res.consents || {};
  } catch {
    /* offline / not authenticated — skip */
  }
}

// Show consent banner if user hasn't consented to essential features
function checkConsentBanner() {
  const consentedProfile = userConsents['profile_storage'];
  if (!consentedProfile || consentedProfile.granted === false) {
    const banner = document.getElementById('consent-banner');
    if (banner) banner.style.display = 'flex';
  }
}

// Accept all essential consents via API
async function acceptEssentialConsents() {
  const essential = ['profile_storage', 'financial_tracking', 'partner_data'];
  for (const feature of essential) {
    if (!userConsents[feature] || userConsents[feature].granted === false) {
      try {
        await api.post('/dpdp/consent', { feature, granted: true });
      } catch { /* individual failure ok */ }
    }
  }
  const banner = document.getElementById('consent-banner');
  if (banner) banner.style.display = 'none';
  showToast('Consent saved. You can manage preferences in Settings > Privacy.', 'success');
}

// Toggle consent for a specific feature
async function toggleConsent(feature: string, granted: boolean) {
  try {
    await api.post('/dpdp/consent', { feature, granted });
    userConsents[feature] = { feature, granted, granted_at: new Date().toISOString() };
    showToast(granted ? `Consent granted for ${feature}` : `Consent withdrawn for ${feature}`, 'success');
    renderConsentSettings();
  } catch (err: any) {
    showToast(err.message || 'Failed to update consent', 'error');
  }
}

// Render consent toggles in settings
function renderConsentSettings() {
  const container = document.getElementById('consent-settings-list');
  if (!container) return;

  const featureLabels: Record<string, string> = {
    profile_storage: 'Profile Storage',
    financial_tracking: 'Financial Tracking',
    partner_data: 'Partner Data',
    ai_processing: 'AI Processing',
    email_updates: 'Email Updates',
    marketing: 'Marketing',
  };

  const featureDescriptions: Record<string, string> = {
    profile_storage: 'Store your name, email, and profile data',
    financial_tracking: 'Record and manage transactions, expenses, income',
    partner_data: 'Store partner names, GSTIN, and ownership info',
    ai_processing: 'AI-powered transaction categorization and analytics',
    email_updates: 'Periodic reports, reminders, and notifications',
    marketing: 'Promotional emails and feature announcements',
  };

  let html = '<div style="margin-bottom:12px;"><p style="font-size:13px;color:var(--muted-fg);">Granular consent per DPDP Act 2023. Your choices are recorded with IP and timestamp for audit.</p></div>';
  for (const feature of consentFeatures) {
    const consent = userConsents[feature];
    const granted = consent ? consent.granted : false;
    const label = featureLabels[feature] || feature;
    const desc = featureDescriptions[feature] || '';
    const checkedAttr = granted ? 'checked' : '';
    html += `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 0;border-bottom:1px solid var(--border);">
        <div>
          <div style="font-size:14px;font-weight:500;">${label}</div>
          <div style="font-size:12px;color:var(--muted-fg);">${desc}</div>
        </div>
        <label style="position:relative;display:inline-block;width:44px;height:24px;flex-shrink:0;margin-left:16px;">
          <input type="checkbox" data-feature="${feature}" ${checkedAttr} style="opacity:0;width:0;height:0;">
          <span style="position:absolute;cursor:pointer;inset:0;background:${granted ? 'var(--accent)' : 'var(--muted)'};border-radius:24px;transition:0.3s;">
            <span style="position:absolute;content:'';height:18px;width:18px;border-radius:50%;background:white;top:3px;left:${granted ? '23px' : '3px'};transition:0.3s;"></span>
          </span>
        </label>
      </div>
    `;
  }
  container.innerHTML = html;

  container.querySelectorAll('input[type="checkbox"]').forEach(el => {
    el.addEventListener('change', async (e) => {
      const input = e.target as HTMLInputElement;
      const feature = input.dataset.feature!;
      await toggleConsent(feature, input.checked);
    });
  });
}

// Check pending deletion status
async function checkDeletionStatus() {
  try {
    const res = await api.get('/dpdp/deletion-status');
    const pending = document.getElementById('deletion-pending-section');
    const requestBtn = document.getElementById('dpdp-delete-btn') as HTMLButtonElement;
    if (!pending) return;

    if (res.deletion) {
      pending.style.display = 'block';
      const statusEl = document.getElementById('deletion-status-info');
      if (statusEl) {
        const scheduled = new Date(res.deletion.scheduled_for);
        const remaining = Math.max(0, Math.floor((scheduled.getTime() - Date.now()) / (1000 * 60 * 60)));
        statusEl.textContent = `Deletion ${res.deletion.status} — scheduled ${scheduled.toLocaleDateString()} (${remaining}h remaining)`;
      }
      if (requestBtn) requestBtn.disabled = true;
    } else {
      pending.style.display = 'none';
      if (requestBtn) requestBtn.disabled = false;
    }
  } catch { /* ignore */ }
}

// Cancel pending deletion (authenticated)
async function cancelDeletion() {
  if (!confirm('Cancel your pending deletion request? Your account will remain active.')) return;
  try {
    await api.post('/dpdp/cancel-deletion-auth');
    showToast('Deletion request cancelled.', 'success');
    checkDeletionStatus();
  } catch (err: any) {
    showToast(err.message || 'Failed to cancel deletion', 'error');
  }
}

// Export all user data (right to access)
async function exportMyData() {
  try {
    showToast('Exporting your data...', 'info');
    const data = await api.get('/dpdp/access');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chitragupta-data-export-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Data exported successfully', 'success');
  } catch (err: any) {
    showToast(err.message || 'Export failed', 'error');
  }
}

// Request account deletion (right to erasure)
async function requestDeletion() {
  if (!confirm('This will schedule your account for deletion in 48 hours. You can cancel within that window. Continue?')) return;
  try {
    const res = await api.post('/dpdp/erasure', { export_data: true });
    showToast(`Deletion requested. Scheduled for ${new Date(res.scheduled_for).toLocaleDateString()}. Cancel token saved.`, 'success');
    localStorage.setItem('deletionCancelToken', res.cancel_token);
    localStorage.setItem('deletionScheduledAt', res.scheduled_for);
    checkDeletionStatus();
  } catch (err: any) {
    showToast(err.message || 'Deletion request failed', 'error');
  }
}

export function initDpdpListeners() {
  // Load consents on init
  loadConsents().then(() => {
    checkConsentBanner();
  });

  // Consent banner accept
  document.getElementById('consent-accept-btn')?.addEventListener('click', async () => {
    await acceptEssentialConsents();
  });

  // Settings tab — render consent toggles
  document.addEventListener('settings-tab-changed', () => {
    const privacyTab = document.querySelector('[data-settings-tab="privacy"]');
    if (privacyTab) renderConsentSettings();
  });

  // Data export button
  document.getElementById('dpdp-export-btn')?.addEventListener('click', exportMyData);

  // Deletion request button
  document.getElementById('dpdp-delete-btn')?.addEventListener('click', requestDeletion);

  // Cancel deletion button
  document.getElementById('dpdp-cancel-btn')?.addEventListener('click', cancelDeletion);

  // Listen for consent-settings view
  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.matches('[data-dpdp-action="export"]')) exportMyData();
    if (target.matches('[data-dpdp-action="delete"]')) requestDeletion();
    if (target.matches('[data-dpdp-action="cancel-delete"]')) cancelDeletion();
  });

  // Check deletion status when privacy tab opens
  document.addEventListener('settings-tab-changed', () => {
    const privacyTab = document.querySelector('[data-settings-tab="privacy"]');
    if (privacyTab) checkDeletionStatus();
  });
}
