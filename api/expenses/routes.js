import { backfillCategoryExamplesHandler } from './handlers.js';

export function registerExpenseRoutes(app) {
  // Token-guarded, workspace-scoped one-shot backfill. No browser role can
  // reach this route; the examples are derived only from that workspace.
  app.post('/api/v1/organizations/:org_id/expenses/category-examples/backfill', backfillCategoryExamplesHandler);
}
