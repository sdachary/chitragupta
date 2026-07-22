import { api } from './api';

const SESSION_TIMEOUT_MS = 30 * 60 * 1000

function touchSession() {
  localStorage.setItem('sessionLastActivity', Date.now().toString())
}

function checkSession(): boolean {
  const lastStr = localStorage.getItem('sessionLastActivity')
  if (!lastStr) return true
  const elapsed = Date.now() - parseInt(lastStr)
  if (elapsed > SESSION_TIMEOUT_MS) {
    auth.logout()
    return false
  }
  touchSession()
  return true
}

if (typeof window !== 'undefined') {
  ['click', 'keydown', 'scroll', 'mousemove', 'touchstart'].forEach(ev =>
    window.addEventListener(ev, touchSession, { passive: true })
  )
}

export const auth = {
  signup: async (data: any) => {
    const res = await api.post('/auth/signup', {
      ...data,
      emailRedirectTo: window.location.origin
    });
    localStorage.setItem('token', res.token);
    if (res.refreshToken) localStorage.setItem('refreshToken', res.refreshToken);
    localStorage.setItem('userId', res.userId);
    localStorage.setItem('organizationId', res.organizationId);
    localStorage.setItem('organizations', JSON.stringify(res.organizations));
    localStorage.setItem('role', res.role);
    touchSession();
    return res;
  },

  login: async (data: any) => {
    const res = await api.post('/auth/login', data);
    localStorage.setItem('token', res.token);
    if (res.refreshToken) localStorage.setItem('refreshToken', res.refreshToken);
    localStorage.setItem('userId', res.userId);
    localStorage.setItem('organizationId', res.organizationId);
    localStorage.setItem('organizations', JSON.stringify(res.organizations));
    localStorage.setItem('role', res.role);
    touchSession();
    return res;
  },

  switchOrg: async (organizationId: string) => {
    checkSession();
    const res = await api.post('/v1/auth/switch-org', { organizationId });
    localStorage.setItem('token', res.token);
    if (res.refreshToken) localStorage.setItem('refreshToken', res.refreshToken);
    localStorage.setItem('organizationId', res.organizationId);
    localStorage.setItem('role', res.role);
    touchSession();
    return res;
  },

  getOrganizations: async () => {
    const res = await api.get('/v1/auth/orgs');
    return res;
  },

  invite: async (data: { email: string; role: string; memberName: string }) => {
    const res = await api.post('/v1/auth/invite', data);
    return res;
  },

  getCurrentOrg: () => {
    const orgId = localStorage.getItem('organizationId');
    const orgs = auth.getOrganizationsList();
    return orgs.find((o: any) => o.id === orgId) || orgs[0];
  },

  getOrganizationsList: () => {
    const stored = localStorage.getItem('organizations');
    return stored ? JSON.parse(stored) : [];
  },

  getRole: () => localStorage.getItem('role'),

  hasPermission: (permission: string) => {
    const role = auth.getRole();
    const permissions: Record<string, Record<string, boolean>> = {
      OWNER: { canDeleteOrg: true, canManageBilling: true, canManageMembers: true, canManageTransactions: true, canManageServices: true, canInviteMembers: true },
      ADMIN: { canDeleteOrg: false, canManageBilling: false, canManageMembers: true, canManageTransactions: true, canManageServices: true, canInviteMembers: true },
      MEMBER: { canDeleteOrg: false, canManageBilling: false, canManageMembers: false, canManageTransactions: false, canManageServices: false, canInviteMembers: false },
    };
    return permissions[role || 'MEMBER']?.[permission] ?? false;
  },

  logout: async () => {
    const token = localStorage.getItem('token');
    try {
      await fetch(`/api/auth/logout`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      });
    } catch (e) {
      console.error('Logout audit failed', e);
    }
    ['token', 'refreshToken', 'userId', 'organizationId', 'organizations', 'role', 'sessionLastActivity', 'chitragupta-theme'].forEach(k => localStorage.removeItem(k));
    window.location.href = '/login.html';
  },

  getToken: () => localStorage.getItem('token'),
  isAuthenticated: () => !!localStorage.getItem('token'),
};
