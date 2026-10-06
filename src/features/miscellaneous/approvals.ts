import { api } from '../../api';
import { el, showToast, setLoading } from '../../ui-utils';
import { errMsg } from '../../utils';

interface ApprovalRequest {
  id: string;
  requested_by?: { name?: string } | null;
  action: string;
  created_at: string;
  reason?: string;
  payload?: unknown;
}

// APPROVALS
export async function loadApprovalRequests() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  try {
    const requests = await api.get<ApprovalRequest[]>(`/v1/organizations/${organizationId}/approval-requests?status=pending`);
    const container = document.getElementById('approvals-list');
    const badge = document.getElementById('approvals-badge');
    if (!container) return;

    if (badge) {
      badge.textContent = String(requests.length);
      badge.style.display = requests.length > 0 ? 'inline-flex' : 'none';
    }

    if (requests.length === 0) {
      container.replaceChildren(el('div', { className: 'empty-state', text: 'No pending approval requests.' }));
      return;
    }

    container.replaceChildren(...requests.map(req => el('div', { className: 'approval-card', 'data-id': req.id },
      el('div', { className: 'approval-header' },
        el('div', { className: 'avatar', text: req.requested_by?.name?.substring(0, 2).toUpperCase() || '??' }),
        el('div', null,
          el('b', { text: req.requested_by?.name || 'User' }),
          ' requested ',
          el('b', { text: req.action.replace('_', ' ') }),
          el('div', { style: 'font-size:0.75rem;color:var(--mutedForeground);', text: new Date(req.created_at).toLocaleString() })
        )
      ),
      el('div', { className: 'approval-body' },
        el('p', { text: req.reason || 'No reason provided' }),
        el('pre', { className: 'approval-data', text: JSON.stringify(req.payload, null, 2) })
      ),
      el('div', { className: 'approval-footer' },
        el('button', { className: 'btn btn-secondary btn-sm reject-btn', type: 'button', text: 'Reject' }),
        el('button', { className: 'btn btn-primary btn-sm approve-btn', type: 'button', text: 'Approve' })
      )
    )));

    container.querySelectorAll('.approve-btn').forEach(btn => {
      btn.addEventListener('click', () => handleApproval(btn, 'approve'));
    });
    container.querySelectorAll('.reject-btn').forEach(btn => {
      btn.addEventListener('click', () => handleApproval(btn, 'reject'));
    });
  } catch (e) {
    console.error('Failed to load approvals', e);
  }
}

async function handleApproval(btn: Element, action: 'approve' | 'reject') {
  const id = btn.closest('.approval-card')?.getAttribute('data-id');
  const organizationId = localStorage.getItem('organizationId');
  if (!id) return;

  try {
    setLoading(true);
    await api.put(`/v1/organizations/${organizationId}/approval-requests/${id}/${action}`, {});
    showToast(`Request ${action}ed`, 'success');
    loadApprovalRequests();
  } catch (err) {
    showToast(errMsg(err) || `Failed to ${action}`, 'error');
  } finally {
    setLoading(false);
  }
}