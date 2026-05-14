const RBAC = {
  OWNER: {
    canDeleteOrg: true,
    canManageBilling: true,
    canManageMembers: true,
    canManageTransactions: true,
    canManageServices: true,
    canInviteMembers: true,
    canViewAll: true,
  },
  ADMIN: {
    canDeleteOrg: false,
    canManageBilling: false,
    canManageMembers: true,
    canManageTransactions: true,
    canManageServices: true,
    canInviteMembers: true,
    canViewAll: true,
  },
  MEMBER: {
    canDeleteOrg: false,
    canManageBilling: false,
    canManageMembers: false,
    canManageTransactions: false,
    canManageServices: false,
    canInviteMembers: false,
    canViewAll: false,
  },
};

function hasPermission(role, permission) {
  return RBAC[role]?.[permission] ?? false;
}

export { RBAC, hasPermission };
