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
  listWebhookEndpointsHandler,
  createWebhookEndpointHandler,
  getWebhookEndpointHandler,
  updateWebhookEndpointHandler,
  deleteWebhookEndpointHandler,
  rotateWebhookSecretHandler,
  listWebhookDeliveriesHandler,
} from './handlers/webhooks.js';
import {
  listScheduledReportsHandler,
  createScheduledReportHandler,
  updateScheduledReportHandler,
  deleteScheduledReportHandler,
  listReportHistoryHandler,
} from './handlers/scheduled-reports.js';
import {
  listCsvImportsHandler,
  createCsvImportHandler,
  getCsvImportHandler,
} from './handlers/csv-imports.js';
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

function registerSettlementScheduleRoutes(app) {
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
  app.post(
    '/api/v1/organizations/:org_id/settlements/run',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    async (c, next) => { const limitErr = await subscriptionLimitCheck(c, 'transactions'); if (limitErr) return limitErr; await next(); },
    rbacMiddleware('canManageTransactions'),
    runSettlementHandler
  );
}

function registerApprovalWorkflowRoutes(app) {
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
}

function registerWebhookRetryRoutes(app) {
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
}

function registerWebhookEndpointRoutes(app) {
  app.get(
    '/api/v1/organizations/:org_id/webhooks',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    listWebhookEndpointsHandler
  );
  app.post(
    '/api/v1/organizations/:org_id/webhooks',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    createWebhookEndpointHandler
  );
  app.get(
    '/api/v1/organizations/:org_id/webhooks/:webhookId',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    getWebhookEndpointHandler
  );
  app.put(
    '/api/v1/organizations/:org_id/webhooks/:webhookId',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    updateWebhookEndpointHandler
  );
  app.delete(
    '/api/v1/organizations/:org_id/webhooks/:webhookId',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    deleteWebhookEndpointHandler
  );
  app.post(
    '/api/v1/organizations/:org_id/webhooks/:webhookId/rotate-secret',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    rotateWebhookSecretHandler
  );
  app.get(
    '/api/v1/organizations/:org_id/webhooks/:webhookId/deliveries',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    listWebhookDeliveriesHandler
  );
}

function registerScheduledReportRoutes(app) {
  app.get(
    '/api/v1/organizations/:org_id/scheduled-reports',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    listScheduledReportsHandler
  );
  app.post(
    '/api/v1/organizations/:org_id/scheduled-reports',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    createScheduledReportHandler
  );
  app.put(
    '/api/v1/organizations/:org_id/scheduled-reports/:reportId',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    updateScheduledReportHandler
  );
  app.delete(
    '/api/v1/organizations/:org_id/scheduled-reports/:reportId',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    deleteScheduledReportHandler
  );
  app.get(
    '/api/v1/organizations/:org_id/report-history',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    listReportHistoryHandler
  );
  app.get(
    '/api/v1/organizations/:org_id/scheduled-reports/:reportId/history',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    listReportHistoryHandler
  );
}

function registerCsvImportRoutes(app) {
  app.get(
    '/api/v1/organizations/:org_id/csv-imports',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    listCsvImportsHandler
  );
  app.post(
    '/api/v1/organizations/:org_id/csv-imports',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    createCsvImportHandler
  );
  app.get(
    '/api/v1/organizations/:org_id/csv-imports/:importId',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    getCsvImportHandler
  );
}

function registerDeprecatedServiceRoutes(app) {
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

export function registerApprovalRoutes(app) {
  registerSettlementScheduleRoutes(app);
  registerApprovalWorkflowRoutes(app);
  registerWebhookRetryRoutes(app);
  registerWebhookEndpointRoutes(app);
  registerScheduledReportRoutes(app);
  registerCsvImportRoutes(app);
  registerDeprecatedServiceRoutes(app);
}