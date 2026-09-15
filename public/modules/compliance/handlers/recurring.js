import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';

const RecurringTransactionSchema = z.object({
  type: z.enum(['income', 'expense', 'investment', 'withdrawal']),
  amount: z.number().positive(),
  description: z.string().optional(),
  partner_id: z.string().uuid().nullable().optional(),
  service_id: z.string().uuid().nullable().optional(),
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
  const { data, error } = await db.from('recurring_transactions').select('*, partner:partner_id(member_name), service:service_id(name)').eq('organization_id', orgId).order('next_occurrence', { ascending: true });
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
      organization_id: orgId, business_id: orgId, created_by: userId,
      type: body.type, amount: body.amount, description: body.description,
      partner_id: body.partner_id || null, service_id: body.service_id || null,
      frequency: body.frequency, day_of_month: body.day_of_month || null, day_of_week: body.day_of_week || null,
      next_occurrence: body.next_occurrence, end_date: body.end_date || null, max_occurrences: body.max_occurrences || null,
    }).select().single();
    if (error) throw error;
    try { await logAudit(c, 'create', 'recurring_transaction', data.id, null, data); } catch { /* best-effort audit */ }
    return c.json({ recurringTransaction: data }, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function updateRecurringTransactionHandler(c) {
  try {
    const id = c.req.param('id');
    const orgId = c.get('organizationId');
    const body = RecurringTransactionSchema.partial().parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('recurring_transactions').update(body).eq('id', id).eq('organization_id', orgId).select().single();
    if (error) throw error;
    try { await logAudit(c, 'update', 'recurring_transaction', id, null, data); } catch { /* best-effort audit */ }
    return c.json({ recurringTransaction: data });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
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

export async function exportArchiveHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const before = c.req.query('before');
    const format = c.req.query('format') || 'json';
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    let query = db.from('transactions').select('*, partner:partner_id(member_name), service:service_id(name)')
      .eq('business_id', orgId)
      .is('deleted_at', null)
      .order('created_at', { ascending: true });
    if (before) query = query.lt('created_at', before + 'T23:59:59');

    const { data: transactions, error } = await query;
    if (error) throw error;

    if (format === 'csv') {
      const headers = ['id', 'type', 'amount', 'description', 'partner', 'service', 'created_at', 'hsn_sac_code', 'gst_rate', 'cgst_amount', 'sgst_amount', 'igst_amount'];
      const rows = [headers.join(',')];
      for (const t of transactions || []) {
        rows.push([
          t.id, t.type, t.amount, `"${(t.description || '').replace(/"/g, '""')}"`,
          t.partner?.member_name || '', t.service?.name || '', t.created_at,
          t.hsn_sac_code || '', t.gst_rate || '', t.cgst_amount || '', t.sgst_amount || '', t.igst_amount || ''
        ].join(','));
      }
      return c.text(rows.join('\n'), 200, { 'Content-Type': 'text/csv; charset=utf-8' });
    }

    return c.json({ transactions, count: transactions?.length || 0, exportedAt: new Date().toISOString() });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getScheduledReportsHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('scheduled_reports').select('*').eq('organization_id', orgId).order('created_at', { ascending: false });
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json({ scheduled: data || [] });
}

export async function createScheduledReportHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data, error } = await db.from('scheduled_reports').insert({
      organization_id: orgId,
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
  const { data, error } = await db.from('scheduled_reports').update({ is_active: body.is_active }).eq('id', reportId).eq('organization_id', orgId).select().single();
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  try { await logAudit(c, 'update', 'scheduled_report', reportId, null, { is_active: body.is_active }); } catch { /* best-effort audit */ }
  return c.json({ scheduled: data });
}

export async function deleteScheduledReportHandler(c) {
  const orgId = c.get('organizationId');
  const reportId = c.req.param('reportId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { error } = await db.from('scheduled_reports').delete().eq('id', reportId).eq('organization_id', orgId);
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  try { await logAudit(c, 'delete', 'scheduled_report', reportId, null, null); } catch { /* best-effort audit */ }
  return c.json({ success: true });
}

export async function getReportHistoryHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  try {
    const { data, error } = await db.from('report_history').select('*').eq('organization_id', orgId).order('generated_at', { ascending: false }).limit(50);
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

  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data: schedules } = await db.from('scheduled_reports').select('*').eq('is_active', true);

  const results = [];
  const { sendEmail } = await import('../../utils/email.js');
  for (const schedule of (schedules || [])) {
    const now = new Date();
    const period = now.toISOString().slice(0, 7);
    const report = await generateComplianceReport(c.env, schedule.organization_id, schedule.report_type, period, schedule.id);
    for (const email of schedule.email_to || []) {
      sendEmail(c.env, {
        to: email,
        subject: `Report: ${schedule.report_type}`,
        html: `<p>Your scheduled report "${schedule.report_type}" is ready.</p><p>View it in your dashboard.</p>`
      });
    }
    results.push({ schedule_id: schedule.id, success: !!report });
  }

  return c.json({ generated: results.length });
}

async function generateComplianceReport(env, orgId, reportType, period, scheduledReportId = null) {
  const db = getSupabaseAdmin(env) || getSupabase(env);
  const [year, month] = period.split('-').map(Number);
  const startDate = new Date(year, month - 1, 1).toISOString().slice(0, 10);
  const endDate = new Date(year, month, 0).toISOString().slice(0, 10);

  let data = {};

  if (reportType === 'gstr1' || reportType === 'gstr3b') {
    const { data: txns } = await db.from('transactions').select('*, service:service_id(name)').eq('business_id', orgId).eq('type', 'income').gte('created_at', startDate).lte('created_at', endDate + 'T23:59:59');
    data = { period, transactions: txns || [], totalRevenue: (txns || []).reduce((sum, t) => sum + Number(t.amount || 0), 0), totalTax: (txns || []).reduce((sum, t) => sum + Number(t.cgst_amount || 0) + Number(t.sgst_amount || 0) + Number(t.igst_amount || 0), 0) };
  } else if (reportType === 'tds_summary') {
    const { data: tds } = await db.from('tds_tracking').select('*').eq('organization_id', orgId).gte('created_at', startDate).lte('created_at', endDate + 'T23:59:59');
    data = { period, tds_entries: tds || [], totalTds: (tds || []).reduce((sum, t) => sum + Number(t.tds_amount || 0), 0) };
  } else if (reportType === 'profit_loss') {
    const { data: txns } = await db.from('transactions').select('type, amount, revenue_amount, cost_amount').eq('business_id', orgId).gte('created_at', startDate).lte('created_at', endDate + 'T23:59:59');
    const income = (txns || []).filter(t => t.type === 'income').reduce((sum, t) => sum + Number(t.revenue_amount || t.amount || 0), 0);
    const expenses = (txns || []).filter(t => t.type === 'expense').reduce((sum, t) => sum + Number(t.cost_amount || t.amount || 0), 0);
    data = { period, revenue: income, expenses, profit: income - expenses };
  }

  if (scheduledReportId) {
    await Promise.resolve(db.from('scheduled_reports').update({ last_generated_at: new Date().toISOString() }).eq('id', scheduledReportId)).catch(() => {});
  }

  await Promise.resolve(db.from('report_history').insert({
    organization_id: orgId,
    scheduled_report_id: scheduledReportId,
    report_type: reportType,
    period,
    data,
  })).catch(() => {});

  return data;
}
