import { signupHandler, loginHandler, refreshHandler, recoverHandler, resetConfirmHandler, getAuthUserHandler, logoutHandler, ensureAuthUserHandler } from './handlers/auth.js';
import { verifyEmailHandler, sendVerificationHandler } from './handlers/verification.js';
import { switchOrgHandler, listAuthOrgsHandler, inviteMemberHandler, acceptInviteHandler, listOrganizationsHandler, updateOrganizationHandler, deleteOrganizationHandler } from './handlers/org-auth.js';
import { authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import { subscriptionLimitCheck } from '../utils/subscription.js';

export function registerAuthRoutes(app) {
  app.post('/api/auth/sign-up', signupHandler);
  app.post('/api/auth/sign-in', loginHandler);
  app.post('/api/auth/refresh', refreshHandler);
  app.post('/api/auth/recover', recoverHandler);
  app.post('/api/auth/reset-password', resetConfirmHandler);
  app.post('/api/auth/verify-email', verifyEmailHandler);
  app.post('/api/auth/send-verification', authMiddleware, sendVerificationHandler);
  app.get('/api/auth/user', getAuthUserHandler);
  app.get('/api/auth/verify', getAuthUserHandler);
  app.post('/api/auth/logout', logoutHandler);
  app.post('/api/auth/sign-out', logoutHandler);
  app.post('/api/v1/auth/switch-org', authMiddleware, switchOrgHandler);
  app.get('/api/v1/auth/orgs', authMiddleware, listAuthOrgsHandler);
  app.post('/api/v1/auth/invite', authMiddleware, rbacMiddleware('canInviteMembers'), async (c, next) => {
    const user = c.get('user');
    const orgId = user.organizations?.[0]?.id || user.organizationId;
    c.set('organizationId', orgId);
    const limitErr = await subscriptionLimitCheck(c, 'members');
    if (limitErr) return limitErr;
    await next();
  }, inviteMemberHandler);
  app.post('/api/v1/auth/accept-invite', authMiddleware, acceptInviteHandler);
  app.post('/api/auth/ensure-auth-user', ensureAuthUserHandler);
  app.get('/api/v1/organizations', authMiddleware, listOrganizationsHandler);
  app.patch('/api/v1/organizations/:org_id', authMiddleware, rbacMiddleware('canManageSettings'), organizationContextMiddleware, organizationValidationMiddleware, updateOrganizationHandler);
  app.delete('/api/v1/organizations/:org_id', authMiddleware, rbacMiddleware('canDeleteOrg'), organizationContextMiddleware, organizationValidationMiddleware, deleteOrganizationHandler);
}
