import { api } from '../api';

export interface AdminPaymentRequest {
  id: string;
  business_id: string;
  business?: { id?: string; name?: string; subscription_tier?: string };
  tier: string;
  billing_cycle: string;
  amount: number;
  utr: string;
  created_at?: string;
}

function escapeHtml(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

// True when the signed-in user may see the Admin section. Uses the real
// gate (env allowlist OR DB flag, server-side) — a 200 here means access,
// anything else means hidden. Never throws.
export async function probeAdminAccess(): Promise<boolean> {
  try {
    await api.get<{ requests?: unknown[] }>('/v1/admin/payment-requests');
    return true;
  } catch {
    return false;
  }
}

export async function loadAdminQueue(): Promise<void> {
  const list = document.getElementById('admin-requests');
  const errorEl = document.getElementById('admin-error-msg');
  if (!list) return;
  const showError = (err: unknown) => {
    if (!errorEl) return;
    const msg = typeof err === 'string' ? err
      : (err as { error?: { message?: string } })?.error?.message
        || (err as Error)?.message || 'Admin only.';
    errorEl.textContent = msg;
    errorEl.classList.add('show');
  };
  try {
    const res = await api.get<{ requests?: AdminPaymentRequest[] }>('/v1/admin/payment-requests');
    const rows = res.requests || [];
    if (!rows.length) {
      list.innerHTML = '<div class="empty-state">No pending requests.</div>';
      return;
    }
    list.innerHTML = '';
    for (const r of rows) {
      const biz = r.business || {};
      const card = document.createElement('div');
      card.className = 'stat-card';
      card.style.padding = '1.25rem';
      card.innerHTML =
        '<div style="display:flex;justify-content:space-between;gap:1rem;flex-wrap:wrap;align-items:center;">' +
        '<div><div style="font-weight:700;">' + escapeHtml(biz.name || r.business_id) + '</div>' +
        '<div style="font-size:0.8125rem;color:var(--mutedForeground);">' +
        escapeHtml(r.tier) + ' · ' + escapeHtml(r.billing_cycle) + ' · ₹' + Number(r.amount).toLocaleString('en-IN') +
        ' · UTR <strong>' + escapeHtml(r.utr) + '</strong></div>' +
        '<div style="font-size:0.75rem;color:var(--mutedForeground);">requested ' + escapeHtml(r.created_at || '') + '</div></div>' +
        '<div style="display:flex;gap:0.5rem;">' +
        '<button class="btn btn-primary btn-sm" data-act="approve">Approve</button>' +
        '<button class="btn btn-sm" data-act="reject">Reject</button></div></div>';
      card.querySelector('[data-act="approve"]')?.addEventListener('click', () => decideAdminRequest(r.id, 'approve'));
      card.querySelector('[data-act="reject"]')?.addEventListener('click', () => decideAdminRequest(r.id, 'reject'));
      list.appendChild(card);
    }
  } catch (err) {
    showError(err);
  }
}

async function decideAdminRequest(id: string, decision: 'approve' | 'reject'): Promise<void> {
  try {
    await api.post(`/v1/admin/payment-requests/${id}/decide`, { decision });
    await loadAdminQueue();
  } catch (err) {
    const errorEl = document.getElementById('admin-error-msg');
    if (errorEl) {
      errorEl.textContent = (err as Error)?.message || 'Action failed.';
      errorEl.classList.add('show');
    }
  }
}
