import { authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import {
  setup2faHandler,
  verify2faHandler,
  disable2faHandler,
  get2faStatusHandler,
} from './handlers/two-factor.js';
import {
  sendPhoneOTPHandler,
  verifyPhoneOTPHandler,
  getPhoneStatusHandler,
  removePhoneHandler,
} from './handlers/phone-otp.js';
import { getReconciliationHandler } from './handlers/reconciliation.js';
import {
  createBudgetHandler,
  listBudgetsHandler,
  updateBudgetHandler,
  getBudgetHandler,
  getBudgetStatusHandler,
  listBudgetAlertsHandler,
  readBudgetAlertHandler,
  dismissBudgetAlertHandler,
} from './handlers/budgets.js';
import { getAuditLogsHandler } from './handlers/audit-logs.js';
import {
  registerUserHandler,
  getMyProfileHandler,
  updateMyProfileHandler,
  listOrgUsersHandler,
  inviteOrgUserHandler,
  exportUserDataHandler,
  deleteMyAccountHandler,
  getMonitoringErrorsHandler,
  deactivateUserHandler,
} from './handlers/users.js';
import {
  createKarmaTransactionHandler,
  createKarmaPayoutHandler,
  getKarmaTaxSummaryHandler,
  createVishwakarmaAssetHandler,
  getComplianceReportHandler,
  getSyncKeyHandler,
  rotateSyncKeyHandler,
  karmaSyncHandler,
  vishwakarmaSyncHandler,
} from './handlers/integrations.js';

export function registerUserRoutes(app) {
  app.post('/api/v1/auth/2fa/setup', authMiddleware, setup2faHandler);
  app.post('/api/v1/auth/2fa/verify', authMiddleware, verify2faHandler);
  app.post('/api/v1/auth/2fa/disable', authMiddleware, disable2faHandler);
  app.get('/api/v1/auth/2fa/status', authMiddleware, get2faStatusHandler);

  // Phone OTP routes
  app.post('/api/v1/auth/phone/send', authMiddleware, sendPhoneOTPHandler);
  app.post('/api/v1/auth/phone/verify', authMiddleware, verifyPhoneOTPHandler);
  app.get('/api/v1/auth/phone/status', authMiddleware, getPhoneStatusHandler);
  app.delete('/api/v1/auth/phone', authMiddleware, removePhoneHandler);

  app.get('/api/v1/organizations/:org_id/reconciliation', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getReconciliationHandler);

  app.post('/api/v1/organizations/:org_id/budgets', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), createBudgetHandler);
  app.get('/api/v1/organizations/:org_id/budgets', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, listBudgetsHandler);
  app.put('/api/v1/organizations/:org_id/budgets/:budgetId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), updateBudgetHandler);
  app.get('/api/v1/organizations/:org_id/budgets/:budgetId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getBudgetHandler);
  app.get('/api/v1/organizations/:org_id/budgets/:budgetId/status', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getBudgetStatusHandler);
  app.get('/api/v1/organizations/:org_id/budgets/alerts', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, listBudgetAlertsHandler);
  app.put('/api/v1/organizations/:org_id/budgets/alerts/:alertId/read', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, readBudgetAlertHandler);
  app.put('/api/v1/organizations/:org_id/budgets/alerts/:alertId/dismiss', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, dismissBudgetAlertHandler);

  app.get('/api/v1/organizations/:org_id/audit-logs', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getAuditLogsHandler);

  app.post('/api/v1/users/register', registerUserHandler);
  app.get('/api/v1/users/me', authMiddleware, getMyProfileHandler);
  app.patch('/api/v1/users/me', authMiddleware, updateMyProfileHandler);
  // The org-scoped routes carry the workspace context and the membership
  // check. Without them `organizationId` was undefined and the query failed
  // with "invalid input syntax for type uuid: undefined" - and a caller who
  // named any workspace could have read its users.
  app.get('/api/v1/org/users', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, listOrgUsersHandler);
  app.post('/api/v1/org/invite', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, inviteOrgUserHandler);
  app.get('/api/v1/users/me/export', authMiddleware, exportUserDataHandler);
  app.delete('/api/v1/users/me', authMiddleware, deleteMyAccountHandler);
  app.get('/api/v1/organizations/:org_id/monitoring/errors', authMiddleware, organizationContextMiddleware, getMonitoringErrorsHandler);
  app.delete('/api/v1/users/:userId', authMiddleware, deactivateUserHandler);

  app.post('/api/v1/karma/transaction', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, createKarmaTransactionHandler);
  app.post('/api/v1/karma/payout', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, createKarmaPayoutHandler);
  app.get('/api/v1/karma/tax-summary', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getKarmaTaxSummaryHandler);
  app.post('/api/v1/vishwakarma/asset', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, createVishwakarmaAssetHandler);
  app.get('/api/v1/compliance/report', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getComplianceReportHandler);

  // The sync key is a machine credential: it lets its holder write into the
  // ledger. Minting one is an operator action, so it is behind the session -
  // and it is scoped to one workspace, the one the operator names (and whose
  // membership is checked), so a key may not write into another shop's books.
  app.get('/api/v1/sync/key', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getSyncKeyHandler);
  app.post('/api/v1/sync/rotate', rotateSyncKeyHandler);
  app.post('/api/v1/karma/sync', karmaSyncHandler);
  app.post('/api/v1/vishwakarma/sync', vishwakarmaSyncHandler);
}