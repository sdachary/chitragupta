import { authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import { subscriptionLimitCheck } from '../utils/subscription.js';
import { getOrganizationsHandler, createOrganizationHandler, getOrganizationHandler, updateOrganizationHandler, deleteOrganizationHandler, getMembersHandler, updateMemberHandler, invitePartnerHandler } from './handlers/organizations.js';
import { getTransactionsHandler, getTransactionHandler, createTransactionHandler, updateTransactionHandler, deleteTransactionHandler, restoreTransactionHandler, batchTransactionsHandler, createEInvoiceHandler, createEWaybillHandler } from './handlers/transactions.js';
import { getServicesHandler, getServiceHandler, createServiceHandler, deleteServiceHandler, updateServiceHandler, upsertOrgGstConfigHandler, getOrgGstConfigHandler } from './handlers/services.js';
import { calculateSettlementsHandler, getPartnerSummaryHandler, getProfitLossHandler, syncCheckHandler } from './handlers/reports.js';
import { createCustomReportHandler } from '../compliance/handlers/custom-reports.js';
import { getSubscriptionHandler, upgradeSubscriptionHandler, listPaymentRequestsHandler, decidePaymentRequestHandler, getSubscriptionInvoiceHandler } from './handlers/subscription.js';
import { getCapabilitiesHandler, updateCapabilitiesHandler } from './handlers/capabilities.js';

export function registerBusinessRoutes(app) {
  app.get('/api/v1/debug/env', async (c) => {
    const env = c.env;
    return c.json({
      hasSupabaseUrl: !!env.SUPABASE_URL,
      hasSupabaseAnonKey: !!env.SUPABASE_ANON_KEY,
      hasSupabaseSchema: !!env.SUPABASE_SCHEMA,
      keys: Object.keys(env).filter(k => k.includes('SUPABASE') || k.includes('NEXT_PUBLIC')),
    });
  });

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
}
