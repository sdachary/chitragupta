import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';

export async function listScheduledReportsHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db
      .from('scheduled_reports')
      .select('*')
      .eq('workspace_id', orgId)
      .order('created_at', { ascending: false });
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ reports: data || [] });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function createScheduledReportHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const body = await c.req.json();
    const { name, report_type, cron_expression } = body;

    if (!name || !report_type || !cron_expression) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'name, report_type, and cron_expression are required' });
    }

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    
    // Calculate next run time
    const nextRun = calculateNextRun(cron_expression);

    const { data, error } = await db
      .from('scheduled_reports')
      .insert({
        workspace_id: orgId,
        name,
        report_type,
        cron_expression,
        is_active: true,
        next_run_at: nextRun,
      })
      .select('*')
      .single();

    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json(data, 201);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function updateScheduledReportHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const reportId = c.req.param('reportId');
    const body = await c.req.json();
    const { name, report_type, cron_expression, is_active } = body;

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const updates = {};
    if (name !== undefined) updates.name = name;
    if (report_type !== undefined) updates.report_type = report_type;
    if (cron_expression !== undefined) {
      updates.cron_expression = cron_expression;
      updates.next_run_at = calculateNextRun(cron_expression);
    }
    if (is_active !== undefined) updates.is_active = is_active;

    const { data, error } = await db
      .from('scheduled_reports')
      .update(updates)
      .eq('id', reportId)
      .eq('workspace_id', orgId)
      .select('*')
      .single();

    if (error) return errorResponse(c, 'NOT_FOUND', { message: 'Scheduled report not found' });
    return c.json(data);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function deleteScheduledReportHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const reportId = c.req.param('reportId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { error } = await db
      .from('scheduled_reports')
      .delete()
      .eq('id', reportId)
      .eq('workspace_id', orgId);
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ message: 'Scheduled report deleted' });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function listReportHistoryHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const reportId = c.req.param('reportId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const limit = parseInt(c.req.query('limit')) || 50;
    const offset = parseInt(c.req.query('offset')) || 0;
    
    let query = db
      .from('report_history')
      .select('*', { count: 'exact' })
      .eq('workspace_id', orgId)
      .order('generated_at', { ascending: false })
      .range(offset, offset + limit - 1);
    
    if (reportId) {
      query = query.eq('scheduled_report_id', reportId);
    }

    const { data, error, count } = await query;
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ history: data || [], total: count, limit, offset });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

function calculateNextRun(cronExpression) {
  // Simple cron parser for common expressions
  // This is a basic implementation - in production use a proper cron library
  const now = new Date();
  const parts = cronExpression.split(' ');
  
  if (parts.length === 5) {
    const [minute, hour, dayOfMonth, month, dayOfWeek] = parts;
    
    // Handle simple cases
    if (minute !== '*' && hour !== '*' && dayOfMonth === '*' && month === '*' && dayOfWeek === '*') {
      // Daily at specific time
      const next = new Date(now);
      next.setHours(parseInt(hour), parseInt(minute), 0, 0);
      if (next <= now) next.setDate(next.getDate() + 1);
      return next.toISOString();
    }
    
    if (minute !== '*' && hour !== '*' && dayOfMonth !== '*' && month === '*' && dayOfWeek === '*') {
      // Monthly on specific day
      const next = new Date(now);
      next.setDate(parseInt(dayOfMonth));
      next.setHours(parseInt(hour), parseInt(minute), 0, 0);
      if (next <= now) next.setMonth(next.getMonth() + 1);
      return next.toISOString();
    }
  }
  
  // Default: run in 1 hour
  return new Date(Date.now() + 3600000).toISOString();
}

// Scheduled job function to be called by cron
export async function processScheduledReports(env) {
  const { createClient } = await import('@supabase/supabase-js');
  const supabaseUrl = env.SUPABASE_URL;
  const supabaseKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const db = createClient(supabaseUrl, supabaseKey, { db: { schema: 'chitragupta' } });
  
  const now = new Date().toISOString();
  
  const { data: reports, error } = await db
    .from('scheduled_reports')
    .select('*')
    .eq('is_active', true)
    .lte('next_run_at', now);
  
  if (error) {
    console.error('Failed to fetch scheduled reports:', error);
    return;
  }
  
  for (const report of reports || []) {
    try {
      // Generate the report based on type
      await generateReport(db, report);
      
      // Update next run time
      const nextRun = calculateNextRun(report.cron_expression);
      await db
        .from('scheduled_reports')
        .update({ 
          last_generated_at: now,
          next_run_at: nextRun 
        })
        .eq('id', report.id);
    } catch (e) {
      console.error(`Failed to generate report ${report.id}:`, e);
      
      // Record failure
      await db.from('report_history').insert({
        workspace_id: report.workspace_id,
        scheduled_report_id: report.id,
        report_type: report.report_type,
        status: 'failed',
        error_message: e instanceof Error ? e.message : 'Unknown error',
        generated_at: now,
      });
    }
  }
}

async function generateReport(db, report) {
  const now = new Date().toISOString();
  
  // In a real implementation, this would call the actual report generation logic
  // For now, we'll create a placeholder
  await db.from('report_history').insert({
    workspace_id: report.workspace_id,
    scheduled_report_id: report.id,
    report_type: report.report_type,
    status: 'success',
    file_path: `/reports/${report.id}/${now}.xlsx`,
    generated_at: now,
  });
}