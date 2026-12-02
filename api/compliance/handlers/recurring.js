import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';
import { generateComplianceReport, runScheduledReports } from '../../worker/scheduled-reports.js';

const RecurringTransactionSchema = z.object({
  type: z.enum(['income', 'expense', 'investment', 'withdrawal']),
  amount: z.number().positive(),
  description: z.string().optional(),
  partner_id: z.guid().nullable().optional(),
  service_id: z.guid().nullable().optional(),
  frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  day_of_month: z.number().int().min(1).max(31).nullable().optional(),
  day_of_week: z.number().int().min(0).max(6).nullable().optional(),
  next_occurrence: z.string(),
  end_date: z.string().nullable().optional(),
  max_occurrences: z.number().int().positive().nullable().optional(),
  is_active: z.boolean().optional(),
});

export async function getRecurringTransactionsHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('recurring_transactions').select('*, partner:partner_id(member_name), service:service_id(name)').eq('workspace_id', orgId).order('next_occurrence', { ascending: true });
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json({ recurringTransactions: data });
}

export async function createRecurringTransactionHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const userId = c.get('user').userId;
    const body = RecurringTransactionSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('recurring_transactions').insert({
      workspace_id: orgId, created_by: userId,
      type: body.type, amount: body.amount, description: body.description,
      partner_id: body.partner_id || null, service_id: body.service_id || null,
      frequency: body.frequency, day_of_month: body.day_of_month || null, day_of_week: body.day_of_week || null,
      next_occurrence: body.next_occurrence, end_date: body.end_date || null, max_occurrences: body.max_occurrences || null,
    }).select().single();
    if (error) throw error;
    try { await logAudit(c, 'create', 'recurring_transaction', data.id, null, data); } catch { /* best-effort audit */ }
    return c.json({ recurringTransaction: data }, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function updateRecurringTransactionHandler(c) {
  try {
    const id = c.req.param('id');
    const orgId = c.get('organizationId');
    const body = RecurringTransactionSchema.partial().parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('recurring_transactions').update(body).eq('id', id).eq('workspace_id', orgId).select().single();
    if (error) throw error;
    try { await logAudit(c, 'update', 'recurring_transaction', id, null, data); } catch { /* best-effort audit */ }
    return c.json({ recurringTransaction: data });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function deleteRecurringTransactionHandler(c) {
  const id = c.req.param('id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { error } = await db.from('recurring_transactions').update({ is_active: false }).eq('id', id);
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  try { await logAudit(c, 'delete', 'recurring_transaction', id, null, null); } catch { /* best-effort audit */ }
  return c.json({ success: true });
}

export async function getScheduledReportsHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('scheduled_reports').select('*').eq('workspace_id', orgId).order('created_at', { ascending: false });
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json({ scheduled: data || [] });
}

export async function createScheduledReportHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data, error } = await db.from('scheduled_reports').insert({
      workspace_id: orgId,
      report_type: body.report_type,
      frequency: body.frequency,
      format: body.format || 'json',
      email_to: body.email_to || [],
      is_active: body.is_active !== false,
    }).select().single();

    if (error) throw error;
    try { await logAudit(c, 'create', 'scheduled_report', data.id, null, data); } catch { /* best-effort audit */ }
    return c.json({ scheduled: data }, 201);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function updateScheduledReportHandler(c) {
  const orgId = c.get('organizationId');
  const reportId = c.req.param('reportId');
  const body = await c.req.json();
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('scheduled_reports').update({ is_active: body.is_active }).eq('id', reportId).eq('workspace_id', orgId).select().single();
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  try { await logAudit(c, 'update', 'scheduled_report', reportId, null, { is_active: body.is_active }); } catch { /* best-effort audit */ }
  return c.json({ scheduled: data });
}

export async function deleteScheduledReportHandler(c) {
  const orgId = c.get('organizationId');
  const reportId = c.req.param('reportId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { error } = await db.from('scheduled_reports').delete().eq('id', reportId).eq('workspace_id', orgId);
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  try { await logAudit(c, 'delete', 'scheduled_report', reportId, null, null); } catch { /* best-effort audit */ }
  return c.json({ success: true });
}

export async function getReportHistoryHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  try {
    const { data, error } = await db.from('report_history').select('*').eq('workspace_id', orgId).order('generated_at', { ascending: false }).limit(50);
    if (error) {
      if (error.code === '42P01' || error.message?.includes('does not exist')) return c.json({ history: [] });
      return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    }
    return c.json({ history: data || [] });
  } catch {
    return c.json({ history: [] });
  }
}

export async function generateReportHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    if (!body.report_type || !body.period) {
      return errorResponse(c, 'BAD_REQUEST', { message: 'report_type and period (YYYY-MM) are required' });
    }
    if (!/^\d{4}-\d{2}$/.test(body.period)) {
      return errorResponse(c, 'BAD_REQUEST', { message: 'period must be in YYYY-MM format' });
    }
    const report = await generateComplianceReport(c.env, orgId, body.report_type, body.period);
    return c.json(report);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function cronGenerateReportsHandler(c) {
  if (c.req.header('X-Cron-Secret') !== c.env.CRON_SECRET) {
    return errorResponse(c, 'UNAUTHORIZED', { message: 'Unauthorized' });
  }

  // The same code path the cron Worker runs (KAN-132) — one copy of the logic.
  const results = await runScheduledReports(c.env);

  return c.json({ generated: results.length });
}
