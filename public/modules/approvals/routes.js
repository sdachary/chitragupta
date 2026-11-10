import { authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import { subscriptionLimitCheck } from '../utils/subscription.js';
import {
  createSettlementScheduleHandler,
  listSettlementSchedulesHandler,
  updateSettlementScheduleHandler,
  deleteSettlementScheduleHandler,
} from './handlers/settlement-schedules.js';
import { runSettlementHandler } from './handlers/settlement-run.js';
import {
  createApprovalRequestHandler,
  listApprovalRequestsHandler,
  approveApprovalRequestHandler,
  rejectApprovalRequestHandler,
} from './handlers/approvals.js';
import {
  listWebhookRetriesHandler,
  retryWebhookHandler,
} from './handlers/webhook-retries.js';
import {
  listDeprecatedServicesHandler,
  createDeprecatedServiceHandler,
  deleteDeprecatedServiceHandler,
} from './handlers/deprecated-services.js';

// Internal helper (not exported as HTTP handler)
export async function updateApprovalStatus(db, requestId, user, status, review_note) {
  const { data, error } = await db.from('approval_requests').update({
    status,
    reviewed_by: user.userId,
    review_note: review_note || null,
    reviewed_at: new Date().toISOString(),
  }).eq('id', requestId).select().single();
  if (error) throw error;
  return data;
}

export function registerApprovalRoutes(app) {
  // ════════════════════════════════════════════════════════════════════════
  // SETTLEMENT SCHEDULING
  // ════════════════════════════════════════════════════════════════════════

  app.post(
    '/api/v1/organizations/:org_id/settlement-schedules',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    createSettlementScheduleHandler
  );

  app.get(
    '/api/v1/organizations/:org_id/settlement-schedules',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    listSettlementSchedulesHandler
  );

  app.put(
    '/api/v1/organizations/:org_id/settlement-schedules/:scheduleId',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    updateSettlementScheduleHandler
  );

  app.delete(
    '/api/v1/organizations/:org_id/settlement-schedules/:scheduleId',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    deleteSettlementScheduleHandler
  );

  // Execute settlement: creates settlement transactions to balance partners
  app.post(
    '/api/v1/organizations/:org_id/settlements/run',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    async (c, next) => { const limitErr = await subscriptionLimitCheck(c, 'transactions'); if (limitErr) return limitErr; await next(); },
    rbacMiddleware('canManageTransactions'),
    runSettlementHandler
  );

  // ════════════════════════════════════════════════════════════════════════
  // APPROVAL WORKFLOWS
  // ════════════════════════════════════════════════════════════════════════

  app.post(
    '/api/v1/organizations/:org_id/approval-requests',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    createApprovalRequestHandler
  );

  app.get(
    '/api/v1/organizations/:org_id/approval-requests',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    listApprovalRequestsHandler
  );

  app.put(
    '/api/v1/organizations/:org_id/approval-requests/:requestId/approve',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    approveApprovalRequestHandler
  );

  app.put(
    '/api/v1/organizations/:org_id/approval-requests/:requestId/reject',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    rejectApprovalRequestHandler
  );

  // ════════════════════════════════════════════════════════════════════════
  // WEBHOOK RETRIES
  // ════════════════════════════════════════════════════════════════════════

  app.get(
    '/api/v1/organizations/:org_id/webhook-retries',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    listWebhookRetriesHandler
  );

  app.post(
    '/api/v1/organizations/:org_id/webhook-retries/:retryId/retry',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    retryWebhookHandler
  );

  // ════════════════════════════════════════════════════════════════════════
  // DEPRECATED /api/businesses/* SERVICES (alias for /api/v1/organizations/*)
  // ════════════════════════════════════════════════════════════════════════

  app.get(
    '/api/businesses/:businessId/services',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    listDeprecatedServicesHandler
  );

  app.post(
    '/api/businesses/:businessId/services',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageServices'),
    createDeprecatedServiceHandler
  );

  app.delete(
    '/api/businesses/:businessId/services/:serviceId',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageServices'),
    deleteDeprecatedServiceHandler
  );
}