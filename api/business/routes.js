import { authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import { subscriptionLimitCheck } from '../utils/subscription.js';
import { getOrganizationsHandler, createOrganizationHandler, getOrganizationHandler, updateOrganizationHandler, deleteOrganizationHandler, getMembersHandler, updateMemberHandler, invitePartnerHandler } from './handlers/organizations.js';
import { getTransactionsHandler, getTransactionHandler, createTransactionHandler, updateTransactionHandler, deleteTransactionHandler, restoreTransactionHandler, batchTransactionsHandler, createEInvoiceHandler, cancelEInvoiceHandler, createEWaybillHandler } from './handlers/transactions.js';
import { getServicesHandler, getServiceHandler, createServiceHandler, deleteServiceHandler, updateServiceHandler, upsertOrgGstConfigHandler, getOrgGstConfigHandler } from './handlers/services.js';
import { calculateSettlementsHandler, getPartnerSummaryHandler, getProfitLossHandler, syncCheckHandler } from './handlers/reports.js';
import { createCustomReportHandler } from '../compliance/handlers/custom-reports.js';
import { getSubscriptionHandler, upgradeSubscriptionHandler, listPaymentRequestsHandler, decidePaymentRequestHandler, getSubscriptionInvoiceHandler } from './handlers/subscription.js';
import { getCapabilitiesHandler, updateCapabilitiesHandler } from './handlers/capabilities.js';
import { getDashboardHandler } from './handlers/dashboard.js';
import { getProfileHandler, updateProfileHandler } from './handlers/profile.js';
import { listPartiesHandler, getPartyHandler, createPartyHandler, updatePartyHandler, deletePartyHandler } from './handlers/parties.js';
import {
  listStockHandler,
  createStockHandler,
  updateStockHandler,
  deleteStockHandler,
  listStockBatchesHandler,
  createStockBatchHandler,
  deleteStockBatchHandler,
  listStockVariantsHandler,
  createStockVariantHandler,
  deleteStockVariantHandler,
} from './handlers/stock.js';
import { listAdminSubscriptionsHandler, updateAdminSubscriptionHandler } from './handlers/admin-subscriptions.js';
import { createInvoiceHandler } from './handlers/invoices.js';

export function registerBusinessRoutes(app) {
  app.get('/api/v1/organizations', authMiddleware, getOrganizationsHandler);
  app.post('/api/v1/organizations', authMiddleware, createOrganizationHandler);
  app.get('/api/v1/organizations/:org_id', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getOrganizationHandler);
  app.put('/api/v1/organizations/:org_id', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, updateOrganizationHandler);
  app.delete('/api/v1/organizations/:org_id', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canDeleteOrg'), deleteOrganizationHandler);
  app.get('/api/v1/organizations/:org_id/members', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getMembersHandler);
  app.patch('/api/v1/organizations/:org_id/members/:memberId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), updateMemberHandler);

  app.get('/api/v1/organizations/:org_id/transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getTransactionsHandler);
  app.get('/api/v1/organizations/:org_id/transactions/:txnId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getTransactionHandler);
  app.post('/api/v1/organizations/:org_id/transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c, next) => { const limitErr = await subscriptionLimitCheck(c, 'transactions'); if (limitErr) return limitErr; await next(); }, rbacMiddleware('canManageTransactions'), createTransactionHandler);
  app.patch('/api/v1/organizations/:org_id/transactions/:txnId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), updateTransactionHandler);
  app.delete('/api/v1/organizations/:org_id/transactions/:txnId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), deleteTransactionHandler);
  app.patch('/api/v1/organizations/:org_id/transactions/:txnId/restore', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), restoreTransactionHandler);
  app.post('/api/v1/organizations/:org_id/transactions/batch', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c, next) => { const limitErr = await subscriptionLimitCheck(c, 'transactions'); if (limitErr) return limitErr; await next(); }, rbacMiddleware('canManageTransactions'), batchTransactionsHandler);
  app.post('/api/v1/organizations/:org_id/transactions/:txn_id/e-invoice', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), createEInvoiceHandler);
  app.post('/api/v1/organizations/:org_id/transactions/:txn_id/e-waybill', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), createEWaybillHandler);
  // Cancelling an IRN means telling the GST portal: until the portal has
  // cancelled it, the IRN is still live. The API refuses to mark it
  // cancelled on its own (KAN-131).
  app.post('/api/v1/organizations/:org_id/einvoices/:id/cancel', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), cancelEInvoiceHandler);

  app.get('/api/v1/organizations/:org_id/services', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getServicesHandler);
  app.get('/api/v1/organizations/:org_id/services/:serviceId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getServiceHandler);
  app.post('/api/v1/organizations/:org_id/services', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), createServiceHandler);
  app.delete('/api/v1/organizations/:org_id/services/:serviceId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), deleteServiceHandler);
  app.put('/api/v1/organizations/:org_id/services/:serviceId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), updateServiceHandler);
  app.post('/api/v1/organizations/:org_id/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), upsertOrgGstConfigHandler);
  app.get('/api/v1/organizations/:org_id/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getOrgGstConfigHandler);

  app.get('/api/v1/organizations/:org_id/settlements/calculate', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, calculateSettlementsHandler);
  app.post('/api/v1/organizations/:org_id/invite-partner', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, invitePartnerHandler);
  app.get('/api/v1/organizations/:org_id/reports/partner-summary', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getPartnerSummaryHandler);
  app.get('/api/v1/organizations/:org_id/reports/profit-loss', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getProfitLossHandler);
  app.post('/api/v1/organizations/:org_id/custom-reports', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, createCustomReportHandler);
  app.get('/api/v1/organizations/:org_id/subscription', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getSubscriptionHandler);
  app.get('/api/v1/organizations/:org_id/subscription/invoice/:requestId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getSubscriptionInvoiceHandler);
  app.post('/api/v1/organizations/:org_id/subscription/upgrade', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), upgradeSubscriptionHandler);
  app.get('/api/v1/admin/payment-requests', authMiddleware, listPaymentRequestsHandler);
  app.post('/api/v1/admin/payment-requests/:requestId/decide', authMiddleware, decidePaymentRequestHandler);
  app.get('/api/v1/organizations/:org_id/sync-check', authMiddleware, organizationContextMiddleware, syncCheckHandler);
  app.get('/api/v1/organizations/:org_id/capabilities', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getCapabilitiesHandler);
  app.put('/api/v1/organizations/:org_id/capabilities', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), updateCapabilitiesHandler);

  // The dashboard, the shop profile and the two tables the browser used to
  // write straight to PostgREST as the anon role (KAN-125).
  app.get('/api/v1/organizations/:org_id/dashboard', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getDashboardHandler);
  app.get('/api/v1/organizations/:org_id/profile', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getProfileHandler);
  app.put('/api/v1/organizations/:org_id/profile', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), updateProfileHandler);

  // A bill is an invoice document plus a ledger entry, written together.
  app.post('/api/v1/organizations/:org_id/invoices', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c, next) => { const limitErr = await subscriptionLimitCheck(c, 'transactions'); if (limitErr) return limitErr; await next(); }, rbacMiddleware('canManageTransactions'), createInvoiceHandler);

  app.get('/api/v1/organizations/:org_id/parties', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, listPartiesHandler);
  app.get('/api/v1/organizations/:org_id/parties/:partyId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, getPartyHandler);
  app.post('/api/v1/organizations/:org_id/parties', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), createPartyHandler);
  app.patch('/api/v1/organizations/:org_id/parties/:partyId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), updatePartyHandler);
  app.delete('/api/v1/organizations/:org_id/parties/:partyId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), deletePartyHandler);

  app.get('/api/v1/organizations/:org_id/stock', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, listStockHandler);
  app.post('/api/v1/organizations/:org_id/stock', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), createStockHandler);
  app.patch('/api/v1/organizations/:org_id/stock/:stockId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), updateStockHandler);
  app.delete('/api/v1/organizations/:org_id/stock/:stockId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), deleteStockHandler);
  app.get('/api/v1/organizations/:org_id/stock/:stockId/batches', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, listStockBatchesHandler);
  app.post('/api/v1/organizations/:org_id/stock/:stockId/batches', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), createStockBatchHandler);
  app.delete('/api/v1/organizations/:org_id/stock/:stockId/batches/:batchId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), deleteStockBatchHandler);
  app.get('/api/v1/organizations/:org_id/stock/:stockId/variants', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, listStockVariantsHandler);
  app.post('/api/v1/organizations/:org_id/stock/:stockId/variants', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), createStockVariantHandler);
  app.delete('/api/v1/organizations/:org_id/stock/:stockId/variants/:variantId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), deleteStockVariantHandler);

  app.get('/api/v1/admin/subscriptions', authMiddleware, listAdminSubscriptionsHandler);
  app.patch('/api/v1/admin/subscriptions/:workspaceId', authMiddleware, updateAdminSubscriptionHandler);
}
