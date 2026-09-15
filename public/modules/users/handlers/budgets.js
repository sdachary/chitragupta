import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';
import { z } from 'zod';

const BudgetSchema = z.object({
  name: z.string().min(1, 'Budget name is required'),
  type: z.enum(['monthly', 'quarterly', 'yearly', 'custom']),
  category: z.enum(['expense', 'income', 'investment']),
  limit_amount: z.number().positive('Limit must be positive'),
  alert_thresholds: z.array(z.number().min(0).max(100)).optional(),
  alert_channels: z.array(z.enum(['in_app', 'email'])).optional(),
  start_date: z.string(),
  end_date: z.string(),
  partner_id: z.string().uuid().optional()
});

export async function createBudgetHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const body = BudgetSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('budgets').insert({
      organization_id: orgId,
      name: body.name,
      category: body.category,
      limit_amount: body.limit_amount,
    }).select().single();
    if (error) throw error;
    try { await logAudit(c, 'create', 'budget', data.id, null, data); } catch { /* best-effort audit */ }
    return c.json(data, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function listBudgetsHandler(c) {
  const orgId = c.req.param('org_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('budgets').select('*').eq('organization_id', orgId).order('created_at', { ascending: false });
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

  const budgetsWithSpent = await Promise.all((data || []).map(async (budget) => {
    const { data: txnData } = await db.from('transactions').select('amount')
      .eq('organization_id', orgId)
      .eq('type', budget.category === 'expense' ? 'expense' : budget.category === 'income' ? 'income' : 'investment')
      .is('deleted_at', null)
      .gte('created_at', budget.start_date)
      .lte('created_at', budget.end_date + 'T23:59:59')
      .eq('partner_id', budget.partner_id || 'not.is');

    const spent = txnData?.reduce((sum, t) => sum + Number(t.amount), 0) || 0;
    return { ...budget, current_spent: spent };
  }));

  return c.json(budgetsWithSpent);
}

export async function updateBudgetHandler(c) {
  try {
    const budgetId = c.req.param('budgetId');
    const body = BudgetSchema.partial().parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const updateData = { updated_at: new Date().toISOString() };
    if (body.name !== undefined) updateData.name = body.name;
    if (body.category !== undefined) updateData.category = body.category;
    if (body.limit_amount !== undefined) updateData.limit_amount = body.limit_amount;
    const { data, error } = await db.from('budgets').update(updateData).eq('id', budgetId).select().single();
    if (error) throw error;
    try { await logAudit(c, 'update', 'budget', budgetId, null, data); } catch { /* best-effort audit */ }
    return c.json(data);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getBudgetHandler(c) {
  const orgId = c.req.param('org_id');
  const budgetId = c.req.param('budgetId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('budgets').select('*').eq('id', budgetId).eq('organization_id', orgId).single();
  if (error || !data) return errorResponse(c, 'NOT_FOUND', { message: 'Budget not found' });
  return c.json(data);
}

export async function getBudgetStatusHandler(c) {
  const budgetId = c.req.param('budgetId');
  const orgId = c.req.param('org_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const { data: budget, error } = await db.from('budgets').select('*').eq('id', budgetId).single();
  if (error || !budget) return errorResponse(c, 'NOT_FOUND', { message: 'Budget not found' });

  const { data: txns } = await db.from('transactions').select('amount')
    .eq('organization_id', orgId)
    .eq('type', budget.category === 'expense' ? 'expense' : budget.category === 'income' ? 'income' : 'investment')
    .is('deleted_at', null)
    .gte('created_at', budget.start_date)
    .lte('created_at', budget.end_date + 'T23:59:59');

  const currentSpent = txns?.reduce((sum, t) => sum + Number(t.amount), 0) || 0;
  const percentage = (currentSpent / Number(budget.limit_amount)) * 100;
  const remaining = Number(budget.limit_amount) - currentSpent;

  const { data: alerts } = await db.from('budget_alerts').select('*').eq('budget_id', budgetId).order('threshold', { ascending: true });

  return c.json({
    budget_id: budget.id,
    name: budget.name,
    limit: Number(budget.limit_amount),
    current_spent: currentSpent,
    percentage: Math.round(percentage * 100) / 100,
    remaining: remaining < 0 ? 0 : remaining,
    is_exceeded: percentage >= 100,
    alerts: alerts || []
  });
}

export async function listBudgetAlertsHandler(c) {
  const orgId = c.req.param('org_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('budget_alerts')
    .select('*, budget:budget_id(name, category, limit_amount)')
    .eq('organization_id', orgId)
    .eq('is_dismissed', false)
    .order('id', { ascending: false });
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json(data || []);
}

export async function readBudgetAlertHandler(c) {
  const alertId = c.req.param('alertId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('budget_alerts').update({ is_read: true }).eq('id', alertId).select().single();
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json(data);
}

export async function dismissBudgetAlertHandler(c) {
  const alertId = c.req.param('alertId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('budget_alerts').update({ is_dismissed: true }).eq('id', alertId).select().single();
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json(data);
}