import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';

const SettlementScheduleSchema = z.object({
  frequency: z.enum(['daily', 'weekly', 'monthly', 'quarterly']),
  day_of_week: z.number().min(0).max(6).optional(),
  day_of_month: z.number().min(1).max(31).optional(),
  run_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Must be HH:MM format'),
  is_active: z.boolean().optional(),
});

export async function createSettlementScheduleHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const body = SettlementScheduleSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('settlement_schedules').insert({
      organization_id: orgId,
      ...body,
    }).select().single();
    if (error) throw error;
    return c.json(data, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function listSettlementSchedulesHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('settlement_schedules').select('*').eq('organization_id', orgId).order('created_at', { ascending: false });
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json(Array.isArray(data) ? data : []);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function updateSettlementScheduleHandler(c) {
  try {
    const scheduleId = c.req.param('scheduleId');
    const body = SettlementScheduleSchema.partial().parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('settlement_schedules').update({ ...body, updated_at: new Date().toISOString() }).eq('id', scheduleId).select().single();
    if (error) throw error;
    return c.json(data);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function deleteSettlementScheduleHandler(c) {
  try {
    const scheduleId = c.req.param('scheduleId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { error } = await db.from('settlement_schedules').delete().eq('id', scheduleId);
    return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json({ success: true });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}