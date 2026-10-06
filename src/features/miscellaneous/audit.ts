import { api } from '../../api';
import { el, showToast, setLoading } from '../../ui-utils';

// AUDIT LOGS
interface AuditLogEntry {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  old_values: unknown;
  new_values: unknown;
  ip_address: string;
  user_agent: string;
  created_at: string;
  user: { id: string; email: string; name: string } | null;
}

const auditState = {
  entries: [] as AuditLogEntry[],
  total: 0,
  offset: 0,
  limit: 50
};

export async function loadAuditLogs(append = false) {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  const action = (document.getElementById('audit-filter-action') as HTMLSelectElement)?.value || '';
  const entity = (document.getElementById('audit-filter-entity') as HTMLSelectElement)?.value || '';
  const from = (document.getElementById('audit-filter-from') as HTMLInputElement)?.value || '';
  const to = (document.getElementById('audit-filter-to') as HTMLInputElement)?.value || '';

  if (!append) auditState.offset = 0;

  try {
    setLoading(true);
    const params = new URLSearchParams();
    if (action) params.set('action', action);
    if (entity) params.set('entity', entity);
    if (from) params.set('start_date', from);
    if (to) params.set('end_date', to);
    params.set('limit', String(auditState.limit));
    params.set('offset', String(auditState.offset));

    const res = await api.get<{ logs?: AuditLogEntry[]; total?: number }>(`/v1/organizations/${organizationId}/audit-logs?${params}`);
    const entries: AuditLogEntry[] = res.logs || [];
    auditState.total = res.total || 0;

    if (append) {
      auditState.entries = [...auditState.entries, ...entries];
    } else {
      auditState.entries = entries;
    }

    renderAuditLogs();
    renderAuditPagination();
  } catch (err) {
    console.error('Failed to load audit logs', err);
    showToast('Failed to load audit logs', 'error');
  } finally {
    setLoading(false);
  }
}

export function renderAuditLogs() {
  const container = document.getElementById('audit-log-list');
  if (!container) return;

  if (auditState.entries.length === 0) {
    container.replaceChildren(el('div', { className: 'empty-state', text: 'No audit log entries found.' }));
    return;
  }

  const items = auditState.entries.map(entry => {
    const details = entry.old_values || entry.new_values
      ? JSON.stringify({ old: entry.old_values || {}, new: entry.new_values || {} })
      : '-';
    const userName = entry.user?.name || entry.user?.email || 'System';
    const time = new Date(entry.created_at).toLocaleString();

    return el('div', { className: 'audit-item' },
      el('div', { className: 'audit-header' },
        el('span', { className: `audit-action audit-action-${entry.action}`, text: entry.action.toUpperCase() }),
        el('span', { className: 'audit-time', text: time })
      ),
      el('div', { className: 'audit-body' },
        el('p', null,
          el('b', { text: 'Entity:' }),
          ` ${entry.entity_type} (${entry.entity_id})`
        ),
        el('p', null, el('b', { text: 'User:' }), ` ${userName}`),
        el('p', null, el('b', { text: 'IP:' }), ` ${entry.ip_address}`),
        el('div', { className: 'audit-details' },
          el('button', { className: 'btn-link view-audit-details-btn', type: 'button', text: 'View Changes' }),
          el('pre', { className: 'audit-json', style: 'display:none;', text: details })
        )
      )
    );
  });
  container.replaceChildren(...items);

  container.querySelectorAll('.view-audit-details-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const pre = (btn as HTMLElement).nextElementSibling as HTMLElement;
      if (pre) pre.style.display = pre.style.display === 'none' ? 'block' : 'none';
    });
  });
}

export function renderAuditPagination() {
  const container = document.getElementById('audit-pagination');
  if (!container) return;

  if (auditState.total <= auditState.limit) {
    container.replaceChildren();
    return;
  }

  const hasMore = auditState.offset + auditState.limit < auditState.total;
  container.replaceChildren(
    hasMore
      ? el('button', { className: 'btn btn-secondary', id: 'load-more-audit-btn', type: 'button', text: 'Load More' })
      : el('p', { style: 'text-align:center;color:var(--mutedForeground);font-size:0.75rem;', text: 'End of logs' })
  );

  document.getElementById('load-more-audit-btn')?.addEventListener('click', () => {
    auditState.offset += auditState.limit;
    loadAuditLogs(true);
  });
}