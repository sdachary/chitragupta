import { authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import { backfillCategoryExamplesHandler, categorizeExpenseHandler } from './handlers.js';

export function registerExpenseRoutes(app) {
  // Token-guarded, workspace-scoped one-shot backfill. No browser role can
  // reach this route; the examples are derived only from that workspace.
  app.post('/api/v1/organizations/:org_id/expenses/category-examples/backfill', backfillCategoryExamplesHandler);

  // A read-only suggestion for an expense being entered. It uses the
  // workspace's own examples/services and never invents a category.
  app.post(
    '/api/v1/organizations/:org_id/expenses/categorize',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    rbacMiddleware('canManageTransactions'),
    categorizeExpenseHandler,
  );
}
