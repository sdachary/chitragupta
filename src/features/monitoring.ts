import { api } from '../api';
import { el } from '../ui-utils';

interface SubscriptionStatus {
  tier?: string;
  usage?: { transactions?: number; members?: number };
  limits?: { transactions?: number };
}

interface MonitorError {
  created_at: string;
  message?: string;
  error?: string;
  severity?: string;
}

interface MonitorErrors {
  count?: number;
  errors?: MonitorError[];
}

export async function loadMonitoring() {
  try {
    const orgId = localStorage.getItem('organizationId');
    if (!orgId) return;

    // API health
    const healthEl = document.getElementById('mon-api-status');
    try {
      await api.get('/health');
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
    const sub = await api.get<SubscriptionStatus>(`/v1/organizations/${orgId}/subscription`);

    const txnEl = document.getElementById('mon-txn-count');
    if (txnEl) txnEl.textContent = String(sub.usage?.transactions || 0);

    const memberEl = document.getElementById('mon-member-count');
    if (memberEl) memberEl.textContent = String(sub.usage?.members || 0);

    const planEl = document.getElementById('mon-plan-usage');
    if (planEl) {
      const txLimit = sub.limits?.transactions === -1 ? '∞' : sub.limits?.transactions;
      planEl.textContent = `${sub.tier} (${sub.usage?.transactions || 0}/${txLimit} txns)`;
    }

    // Recent errors from error_logs
    const errorEl = document.getElementById('mon-error-count');
    const errorListEl = document.getElementById('mon-error-list');
    try {
      const errors = await api.get<MonitorErrors>(`/v1/organizations/${orgId}/monitoring/errors`);
      if (errorEl) errorEl.textContent = String(errors?.count || 0);
      if (errorListEl) {
        if (errors?.errors?.length) {
          errorListEl.replaceChildren(...errors.errors.slice(0, 10).map((e) =>
            el('div', { style: 'padding:6px 0;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;gap:8px;' },
              el('span', { style: 'color:var(--mutedForeground);font-size:0.75rem;white-space:nowrap;', text: new Date(e.created_at).toLocaleDateString('en-IN') }),
              el('span', { style: 'flex:1;', text: e.message || e.error || 'Unknown error' }),
              el('span', { style: `font-size:0.7rem;padding:1px 6px;border-radius:4px;background:${e.severity === 'error' ? 'var(--glow-error)' : 'var(--glow-warning)'};color:${e.severity === 'error' ? 'var(--error)' : 'var(--warning)'};`, text: e.severity || 'info' })
            )
          ));
        } else {
          errorListEl.replaceChildren(el('p', { style: 'color:var(--mutedForeground);', text: 'No recent errors' }));
        }
      }
    } catch {
      if (errorEl) errorEl.textContent = 'N/A';
      if (errorListEl) errorListEl.replaceChildren(el('p', { style: 'color:var(--mutedForeground);', text: 'Error log unavailable' }));
    }

    // Worker uptime (estimated from current time minus session start)
    const uptimeEl = document.getElementById('mon-uptime');
    if (uptimeEl) uptimeEl.textContent = 'Active';
  } catch (e) {
    console.error('Failed to load monitoring data:', e);
  }
}
