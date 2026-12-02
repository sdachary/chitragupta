// Scheduled compliance reports — shared by the cron Worker (KAN-132) and the
// cron-protected API route `POST /api/v1/cron/generate-reports`.
//
// The logic used to live inside the route handler, where nothing could call it
// except that route. It lives here so the scheduled Worker can run it without
// going through HTTP, and so there is one copy of "what a report is".

import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';
import { sendEmail } from '../utils/email.js';

// Generate every active scheduled report for the current month and mail it.
// Returns one result per schedule so a caller can log what happened.
export async function runScheduledReports(env) {
  const db = getSupabaseAdmin(env) || getSupabase(env);
  const { data: schedules } = await db.from('scheduled_reports').select('*').eq('is_active', true);

  const results = [];
  for (const schedule of schedules || []) {
    const period = new Date().toISOString().slice(0, 7);
    const report = await generateComplianceReport(env, schedule.workspace_id, schedule.report_type, period, schedule.id);
    for (const email of schedule.email_to || []) {
      // Awaited on purpose: a scheduled run that fires a mail and exits
      // silently is how a report goes missing without anyone noticing.
      await sendEmail(env, {
        to: email,
        subject: `Report: ${schedule.report_type}`,
        html: `<p>Your scheduled report "${schedule.report_type}" is ready.</p><p>View it in your dashboard.</p>`
      });
    }
    results.push({ schedule_id: schedule.id, success: !!report });
  }

  return results;
}

export async function generateComplianceReport(env, orgId, reportType, period, scheduledReportId = null) {
  const db = getSupabaseAdmin(env) || getSupabase(env);
  const [year, month] = period.split('-').map(Number);
  const startDate = new Date(year, month - 1, 1).toISOString().slice(0, 10);
  const endDate = new Date(year, month, 0).toISOString().slice(0, 10);

  let data = {};

  if (reportType === 'gstr1' || reportType === 'gstr3b') {
    const { data: txns } = await db.from('transactions').select('*, service:service_id(name)').eq('workspace_id', orgId).eq('type', 'income').gte('created_at', startDate).lte('created_at', endDate + 'T23:59:59');
    data = { period, transactions: txns || [], totalRevenue: (txns || []).reduce((sum, t) => sum + Number(t.amount || 0), 0), totalTax: (txns || []).reduce((sum, t) => sum + Number(t.cgst_amount || 0) + Number(t.sgst_amount || 0) + Number(t.igst_amount || 0), 0) };
  } else if (reportType === 'tds_summary') {
    const { data: tds } = await db.from('tds_tracking').select('*').eq('workspace_id', orgId).gte('created_at', startDate).lte('created_at', endDate + 'T23:59:59');
    data = { period, tds_entries: tds || [], totalTds: (tds || []).reduce((sum, t) => sum + Number(t.tds_amount || 0), 0) };
  } else if (reportType === 'profit_loss') {
    const { data: txns } = await db.from('transactions').select('type, amount, revenue_amount, cost_amount').eq('workspace_id', orgId).gte('created_at', startDate).lte('created_at', endDate + 'T23:59:59');
    const income = (txns || []).filter(t => t.type === 'income').reduce((sum, t) => sum + Number(t.revenue_amount || t.amount || 0), 0);
    const expenses = (txns || []).filter(t => t.type === 'expense').reduce((sum, t) => sum + Number(t.cost_amount || t.amount || 0), 0);
    data = { period, revenue: income, expenses, profit: income - expenses };
  }

  if (scheduledReportId) {
    await Promise.resolve(db.from('scheduled_reports').update({ last_generated_at: new Date().toISOString() }).eq('id', scheduledReportId)).catch(() => {});
  }

  await Promise.resolve(db.from('report_history').insert({
    workspace_id: orgId,
    scheduled_report_id: scheduledReportId,
    report_type: reportType,
    period,
    data,
  })).catch(() => {});

  return data;
}
