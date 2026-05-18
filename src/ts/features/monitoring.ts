import { api } from '../api';
import { state } from '../state';

export async function loadMonitoring() {
  try {
    const orgId = localStorage.getItem('organizationId');
    if (!orgId) return;

    // API health
    const healthEl = document.getElementById('mon-api-status');
    try {
      const health: any = await api.get('/health');
      if (healthEl) {
        healthEl.textContent = 'Healthy';
        healthEl.style.color = 'var(--success)';
      }
    } catch {
      if (healthEl) {
        healthEl.textContent = 'Unreachable';
        healthEl.style.color = 'var(--error)';
      }
    }

    // Subscription / usage
    const sub: any = await api.get(`/v1/organizations/${orgId}/subscription`);

    const txnEl = document.getElementById('mon-txn-count');
    if (txnEl) txnEl.textContent = String(sub.usage?.transactions || 0);

    const memberEl = document.getElementById('mon-member-count');
    if (memberEl) memberEl.textContent = String(sub.usage?.members || 0);

    const planEl = document.getElementById('mon-plan-usage');
    if (planEl) {
      const txLimit = sub.limits?.transactions === -1 ? '∞' : sub.limits?.transactions;
      const memLimit = sub.limits?.members === -1 ? '∞' : sub.limits?.members;
      planEl.textContent = `${sub.tier} (${sub.usage?.transactions || 0}/${txLimit} txns)`;
    }

    // Transaction count from state
    const totalTxns = state.transactions?.length || 0;

    // Recent errors from error_logs
    const errorEl = document.getElementById('mon-error-count');
    const errorListEl = document.getElementById('mon-error-list');
    try {
      const errors: any = await api.get(`/v1/organizations/${orgId}/monitoring/errors`);
      if (errorEl) errorEl.textContent = String(errors?.count || 0);
      if (errorListEl) {
        if (errors?.errors?.length) {
          errorListEl.innerHTML = errors.errors.slice(0, 10).map((e: any) =>
            `<div style="padding:6px 0;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;gap:8px;">
              <span style="color:var(--mutedForeground);font-size:0.75rem;white-space:nowrap;">${new Date(e.created_at).toLocaleDateString('en-IN')}</span>
              <span style="flex:1;">${e.message || e.error || 'Unknown error'}</span>
              <span style="font-size:0.7rem;padding:1px 6px;border-radius:4px;background:${e.severity === 'error' ? 'var(--glow-error)' : 'var(--glow-warning)'};color:${e.severity === 'error' ? 'var(--error)' : 'var(--warning)'};">${e.severity || 'info'}</span>
            </div>`
          ).join('');
        } else {
          errorListEl.innerHTML = '<p style="color:var(--mutedForeground);">No recent errors</p>';
        }
      }
    } catch {
      if (errorEl) errorEl.textContent = 'N/A';
      if (errorListEl) errorListEl.innerHTML = '<p style="color:var(--mutedForeground);">Error log unavailable</p>';
    }

    // Worker uptime (estimated from current time minus session start)
    const uptimeEl = document.getElementById('mon-uptime');
    if (uptimeEl) uptimeEl.textContent = 'Active';
  } catch (e) {
    console.error('Failed to load monitoring data:', e);
  }
}
