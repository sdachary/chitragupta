import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';

const GrievanceSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  phone: z.string().optional(),
  grievance_type: z.enum(['access', 'correction', 'erasure', 'consent', 'breach', 'marketing', 'other']),
  description: z.string().min(10),
});

export async function createGrievanceHandler(c) {
  try {
    const raw = await c.req.json();
    // Honeypot: bots POST the hidden #website field — swallow it without
    // persisting anything (fake success keeps them from retrying harder).
    if (typeof raw?.website === 'string' && raw.website.length > 0) {
      return c.json({
        reference_number: `HP-${Date.now().toString(36)}`,
        status: 'received',
        expected_response: '72 hours',
        expected_resolution: '90 days',
        message: 'Grievance received. We will respond within 72 hours.',
      });
    }
    const body = GrievanceSchema.parse(raw);
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const user = c.get('user');
    const { data, error } = await db.from('grievances').insert({
      user_id: user?.userId || null,
      name: body.name,
      email: body.email,
      phone: body.phone,
      grievance_type: body.grievance_type,
      description: body.description,
      status: 'received',
      acknowledged_at: new Date().toISOString(),
    }).select().single();

    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

    return c.json({
      id: data.id,
      reference_number: data.reference_number,
      status: 'received',
      expected_response: '72 hours',
      expected_resolution: '90 days',
      message: 'Grievance received. We will respond within 72 hours.',
    });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getGrievanceStatusHandler(c) {
  try {
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data } = await db.from('grievances').select('id, reference_number, status, created_at, acknowledged_at, resolved_at, expected_response').eq('id', c.req.param('id')).single();
    if (!data) return errorResponse(c, 'NOT_FOUND', { message: 'Grievance not found' });
    return c.json(data);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}