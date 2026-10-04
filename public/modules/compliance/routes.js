import { authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import { subscriptionLimitCheck } from '../utils/subscription.js';
import { createCustomReportHandler } from './handlers/custom-reports.js';
import {
  getGstReportHandler,
  getTaxSummaryHandler,
  exportTaxHandler,
  upsertServiceGstConfigHandler,
  getServiceGstConfigHandler,
  autoCategorizeTaxHandler,
  getOrgGstConfigHandler,
  updateOrgGstConfigHandler,
  getHsnSacCodesHandler,
} from './handlers/gst.js';
import { generateInvoiceHandler, getInvoiceJsonHandler } from './handlers/invoices.js';
import { createTdsEntryHandler, getTdsEntriesHandler } from './handlers/tds.js';
import { getForm26QHandler } from './handlers/form26q.js';
import {
  getDeprecatedOrgHandler,
  getLegacyTransactionsHandler,
  createLegacyTransactionHandler,
  updateLegacyTransactionHandler,
  deleteLegacyTransactionHandler,
  restoreLegacyTransactionHandler,
  getLegacyMembersHandler,
  legacyInvitePartnerHandler,
  updateMemberOwnershipHandler,
  calculateLegacySettlementsHandler,
  getLegacyServicesHandler,
  createLegacyServiceHandler,
  updateLegacyServiceHandler,
  deleteLegacyServiceHandler,
} from './handlers/legacy.js';
import {
  getRecurringTransactionsHandler,
  createRecurringTransactionHandler,
  updateRecurringTransactionHandler,
  deleteRecurringTransactionHandler,
  exportArchiveHandler,
  getScheduledReportsHandler,
  createScheduledReportHandler,
  updateScheduledReportHandler,
  deleteScheduledReportHandler,
  getReportHistoryHandler,
  generateReportHandler,
  cronGenerateReportsHandler,
} from './handlers/recurring.js';

export function registerComplianceRoutes(app) {
  app.post('/api/v1/organizations/:org_id/custom-reports', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, createCustomReportHandler);

  app.get('/api/v1/organizations/:org_id/reports/tax/gst', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getGstReportHandler);
  app.get('/api/v1/organizations/:org_id/reports/tax/summary', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getTaxSummaryHandler);
  app.get('/api/v1/organizations/:org_id/reports/tax/export', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, exportTaxHandler);
  app.post('/api/v1/organizations/:org_id/services/:serviceId/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), upsertServiceGstConfigHandler);
  app.get('/api/v1/organizations/:org_id/services/:serviceId/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getServiceGstConfigHandler);
  app.post('/api/v1/organizations/:org_id/tax/categorize', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), autoCategorizeTaxHandler);
  app.get('/api/v1/organizations/:org_id/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getOrgGstConfigHandler);
  app.put('/api/v1/organizations/:org_id/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), updateOrgGstConfigHandler);
  app.get('/api/v1/hsn-sac-codes', getHsnSacCodesHandler);

  app.post('/api/v1/organizations/:org_id/invoices/generate', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), generateInvoiceHandler);
  app.get('/api/v1/organizations/:org_id/invoices/:id/json', authMiddleware, organizationContextMiddleware, getInvoiceJsonHandler);

  app.post('/api/v1/organizations/:org_id/tds', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), createTdsEntryHandler);
  app.get('/api/v1/organizations/:org_id/tds', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getTdsEntriesHandler);

  // Generates the quarterly 26Q statement (JSON / CSV / print). Does not file it.
  app.get('/api/v1/organizations/:org_id/reports/tax/26q', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getForm26QHandler);

  app.get('/api/businesses/:businessId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getDeprecatedOrgHandler);
  app.get('/api/businesses/:businessId/transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getLegacyTransactionsHandler);
  app.post('/api/businesses/:businessId/transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c, next) => { const limitErr = await subscriptionLimitCheck(c, 'transactions'); if (limitErr) return limitErr; await next(); }, rbacMiddleware('canManageTransactions'), createLegacyTransactionHandler);
  app.patch('/api/businesses/:businessId/transactions/:txnId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), updateLegacyTransactionHandler);
  app.delete('/api/businesses/:businessId/transactions/:txnId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), deleteLegacyTransactionHandler);
  app.patch('/api/businesses/:businessId/transactions/:txnId/restore', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), restoreLegacyTransactionHandler);
  app.get('/api/businesses/:businessId/members', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getLegacyMembersHandler);
  app.post('/api/businesses/:businessId/invite-partner', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, legacyInvitePartnerHandler);
  app.patch('/api/v1/organizations/:org_id/members/:memberId/ownership', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), updateMemberOwnershipHandler);
  app.get('/api/businesses/:businessId/settlements/calculate', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, calculateLegacySettlementsHandler);
  app.get('/api/businesses/:businessId/services', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getLegacyServicesHandler);
  app.post('/api/businesses/:businessId/services', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), createLegacyServiceHandler);
  app.put('/api/businesses/:businessId/services/:serviceId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), updateLegacyServiceHandler);
  app.delete('/api/businesses/:businessId/services/:serviceId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), deleteLegacyServiceHandler);

  app.get('/api/v1/organizations/:org_id/recurring-transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getRecurringTransactionsHandler);
  app.post('/api/v1/organizations/:org_id/recurring-transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c, next) => { const limitErr = await subscriptionLimitCheck(c, 'transactions'); if (limitErr) return limitErr; await next(); }, rbacMiddleware('canManageTransactions'), createRecurringTransactionHandler);
  app.patch('/api/v1/organizations/:org_id/recurring-transactions/:id', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), updateRecurringTransactionHandler);
  app.delete('/api/v1/organizations/:org_id/recurring-transactions/:id', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), deleteRecurringTransactionHandler);
  app.get('/api/v1/organizations/:org_id/archive/export', authMiddleware, organizationContextMiddleware, exportArchiveHandler);

  app.get('/api/v1/organizations/:org_id/scheduled-reports', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getScheduledReportsHandler);
  app.post('/api/v1/organizations/:org_id/scheduled-reports', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), createScheduledReportHandler);
  app.patch('/api/v1/organizations/:org_id/scheduled-reports/:reportId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), updateScheduledReportHandler);
  app.delete('/api/v1/organizations/:org_id/scheduled-reports/:reportId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), deleteScheduledReportHandler);
  app.get('/api/v1/organizations/:org_id/reports/history', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getReportHistoryHandler);
  app.post('/api/v1/organizations/:org_id/reports/generate', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, generateReportHandler);

  app.post('/api/v1/cron/generate-reports', cronGenerateReportsHandler);
}