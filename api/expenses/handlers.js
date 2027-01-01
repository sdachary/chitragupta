import { z } from 'zod';
import { getApiDb } from '../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../utils/errors.js';
import { backfillCategoryExamples } from './category-examples.js';
import { categorizeDescription } from './categorize.js';

const CategorizeSchema = z.object({
  description: z.string().trim().min(1, 'Description is required').max(500, 'Description too long'),
});

const BackfillSchema = z.object({
  limit: z.number().int().min(1).max(200).optional(),
});

/** One-shot backfill of this workspace's own labelled expense descriptions. */
export async function backfillCategoryExamplesHandler(c) {
  try {
    const expected = c.env.EMBED_BACKFILL_TOKEN;
    if (!expected || c.req.header('X-Backfill-Token') !== expected) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    const workspaceId = c.req.param('org_id');
    if (!z.guid().safeParse(workspaceId).success) {
      return validationErrorResponse(c, [{ path: ['org_id'], message: 'invalid workspace id' }]);
    }
    const body = await c.req.json().catch(() => ({}));
    const parsed = BackfillSchema.safeParse(body || {});
    if (!parsed.success) return validationErrorResponse(c, parsed.error.issues);

    const db = getApiDb(c.env);
    const result = await backfillCategoryExamples(db, c.env, workspaceId, parsed.data.limit);
    return c.json({ ok: true, workspace_id: workspaceId, ...result });
  } catch (error) {
    if (error instanceof z.ZodError) return validationErrorResponse(c, error.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  }
}

/** Suggest a category for one expense description; never a silent guess. */
export async function categorizeExpenseHandler(c) {
  try {
    const workspaceId = c.req.param('org_id');
    if (!z.guid().safeParse(workspaceId).success) {
      return validationErrorResponse(c, [{ path: ['org_id'], message: 'invalid workspace id' }]);
    }
    const parsed = CategorizeSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return validationErrorResponse(c, parsed.error.issues);

    const db = getApiDb(c.env);
    const result = await categorizeDescription(
      c.env, db, workspaceId, parsed.data.description,
    );
    return c.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) return validationErrorResponse(c, error.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  }
}
