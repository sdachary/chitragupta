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
import { generateInvoiceHandler, getInvoiceJsonHandler, listEinvoicesHandler, listEWaybillsHandler } from './handlers/invoices.js';
import {
  listGstCredentialsHandler,
  putGstCredentialHandler,
  deleteGstCredentialHandler,
} from './handlers/gst-credentials.js';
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

  // The GST portal credentials of the shop (KAN-148). The portal ties them to
  // one GSTIN, so they are stored per shop and per GSTIN - encrypted, and
  // never sent back.
  app.get('/api/v1/organizations/:org_id/gst-credentials', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), listGstCredentialsHandler);
  app.put('/api/v1/organizations/:org_id/gst-credentials/:gstin', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), putGstCredentialHandler);
  app.delete('/api/v1/organizations/:org_id/gst-credentials/:gstin', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), deleteGstCredentialHandler);
  app.get('/api/v1/hsn-sac-codes', getHsnSacCodesHandler);

  app.post('/api/v1/organizations/:org_id/invoices/generate', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), generateInvoiceHandler);
  app.get('/api/v1/organizations/:org_id/invoices/:id/json', authMiddleware, organizationContextMiddleware, getInvoiceJsonHandler);

  // The compliance page's two lists. They were never registered, so the page
  // showed nothing (KAN-129).
  app.get('/api/v1/organizations/:org_id/einvoices', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, listEinvoicesHandler);
  app.get('/api/v1/organizations/:org_id/ewaybills', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, listEWaybillsHandler);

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

  // The scheduled-report routes live in api/approvals/routes.js — one
  // implementation, one set of paths. This module used to register a second
  // copy of them with a different data model (`frequency`, `format`,
  // `email_to` — columns the table does not have). Because this module was
  // registered first, its copy shadowed the working one: the page read
  // `{ scheduled }` instead of `{ reports }` and creating a schedule failed
  // on a column that does not exist (KAN-129).

  app.post('/api/v1/organizations/:org_id/reports/generate', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, generateReportHandler);

  app.post('/api/v1/cron/generate-reports', cronGenerateReportsHandler);
}