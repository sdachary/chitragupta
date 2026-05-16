import { api } from '../api';
import { state } from '../state';
import { showToast, setLoading, openModal, closeModal } from '../ui-utils';
import { escHtml, formatMoney, generateQRSVG } from '../utils';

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
