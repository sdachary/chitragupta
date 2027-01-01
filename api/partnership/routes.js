import { authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import {
  listCommissionsHandler,
  approveCommissionHandler,
  listCommissionRulesHandler,
  saveCommissionRuleHandler,
  listReferralsHandler,
  createReferralHandler,
  referralClickHandler,
  attributeReferralHandler,
  goldRateHandler,
  goldPriceHandler,
  listPayoutsHandler,
  runPayoutHandler,
  updatePayoutHandler,
  settlementReportHandler,
} from './handlers.js';

// Partnership commissions, referrals, payouts and settlement reports
// (KAN-116..122). Everything is scoped to the workspace in the path.
export function registerPartnershipRoutes(app) {
  const scoped = [authMiddleware, organizationContextMiddleware, organizationValidationMiddleware];

  app.get('/api/v1/organizations/:org_id/partnership/commissions', ...scoped, listCommissionsHandler);
  app.post('/api/v1/organizations/:org_id/partnership/commissions/:entryId/approve', ...scoped, rbacMiddleware('canManageTransactions'), approveCommissionHandler);
  app.get('/api/v1/organizations/:org_id/partnership/rules', ...scoped, listCommissionRulesHandler);
  app.put('/api/v1/organizations/:org_id/partnership/rules', ...scoped, rbacMiddleware('canManageSettings'), saveCommissionRuleHandler);

  app.get('/api/v1/organizations/:org_id/partnership/referrals', ...scoped, listReferralsHandler);
  app.post('/api/v1/organizations/:org_id/partnership/referrals', ...scoped, rbacMiddleware('canManageTransactions'), createReferralHandler);
  app.post('/api/v1/organizations/:org_id/partnership/referrals/click', ...scoped, referralClickHandler);
  app.post('/api/v1/organizations/:org_id/partnership/referrals/attribute', ...scoped, attributeReferralHandler);

  app.get('/api/v1/organizations/:org_id/partnership/gold/rate', ...scoped, goldRateHandler);
  app.post('/api/v1/organizations/:org_id/partnership/gold/price', ...scoped, goldPriceHandler);

  app.get('/api/v1/organizations/:org_id/partnership/payouts', ...scoped, listPayoutsHandler);
  app.post('/api/v1/organizations/:org_id/partnership/payouts', ...scoped, rbacMiddleware('canManageTransactions'), runPayoutHandler);
  app.patch('/api/v1/organizations/:org_id/partnership/payouts/:payoutId', ...scoped, rbacMiddleware('canManageTransactions'), updatePayoutHandler);

  app.get('/api/v1/organizations/:org_id/partnership/reports/settlement', ...scoped, settlementReportHandler);
}
