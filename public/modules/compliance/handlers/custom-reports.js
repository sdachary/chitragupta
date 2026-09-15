import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';

const CustomReportSchema = z.object({
  filters: z.object({
    dateRange: z.object({ start: z.string(), end: z.string() }).optional(),
    types: z.array(z.enum(['income', 'expense', 'investment', 'withdrawal', 'settlement'])).optional(),
    partners: z.array(z.string().uuid()).optional(),
    services: z.array(z.string().uuid()).optional(),
  }),
  groupBy: z.enum(['partner', 'service', 'month', 'type', 'none']).default('none'),
});

export async function createCustomReportHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = CustomReportSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    let query = db.from('transactions').select('*, partner:partner_id(member_name), service:service_id(name)').eq('business_id', orgId).is('deleted_at', null);

    if (body.filters.dateRange) {
      query = query.gte('created_at', body.filters.dateRange.start).lte('created_at', body.filters.dateRange.end);
    }
    if (body.filters.types) {
      query = query.in('type', body.filters.types);
    }
    if (body.filters.partners) {
      query = query.in('partner_id', body.filters.partners);
    }
    if (body.filters.services) {
      query = query.in('service_id', body.filters.services);
    }

    const { data: transactions, error } = await query.order('created_at', { ascending: false });
    if (error) throw error;

    let reportData;
    if (body.groupBy === 'partner') {
      const grouped = {};
      for (const t of transactions || []) {
        const key = t.partner?.member_name || 'Unassigned';
        if (!grouped[key]) grouped[key] = { partner: key, count: 0, total: 0, transactions: [] };
        grouped[key].count++;
        grouped[key].total += Number(t.amount);
        grouped[key].transactions.push(t);
      }
      reportData = Object.values(grouped);
    } else if (body.groupBy === 'service') {
      const grouped = {};
      for (const t of transactions || []) {
        const key = t.service?.name || 'No Service';
        if (!grouped[key]) grouped[key] = { service: key, count: 0, total: 0 };
        grouped[key].count++;
        grouped[key].total += Number(t.amount);
      }
      reportData = Object.values(grouped);
    } else if (body.groupBy === 'month') {
      const grouped = {};
      for (const t of transactions || []) {
        const d = new Date(t.created_at);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        if (!grouped[key]) grouped[key] = { month: key, count: 0, total: 0 };
        grouped[key].count++;
        grouped[key].total += Number(t.amount);
      }
      reportData = Object.values(grouped).sort((a, b) => a.month.localeCompare(b.month));
    } else if (body.groupBy === 'type') {
      const grouped = {};
      for (const t of transactions || []) {
        if (!grouped[t.type]) grouped[t.type] = { type: t.type, count: 0, total: 0 };
        grouped[t.type].count++;
        grouped[t.type].total += Number(t.amount);
      }
      reportData = Object.values(grouped);
    } else {
      reportData = transactions;
    }

    return c.json({ filters: body.filters, groupBy: body.groupBy, total: transactions?.length || 0, data: reportData });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
