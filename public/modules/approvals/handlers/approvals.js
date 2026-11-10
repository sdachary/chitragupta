import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { updateApprovalStatus } from '../routes.js'; // internal helper reused

const ApprovalRequestSchema = z.object({
  entity_type: z.enum(['transaction', 'budget', 'service', 'partner_invite', 'settlement']),
  entity_id: z.guid().optional(),
  action_type: z.enum(['create', 'update', 'delete']),
  payload: z.any().optional(),
  reason: z.string().optional(),
});

export async function createApprovalRequestHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const body = ApprovalRequestSchema.parse(await c.req.json());
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('approval_requests').insert({
      organization_id: orgId,
      requested_by: user.userId,
      ...body,
    }).select().single();
    if (error) throw error;
    return c.json(data, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function listApprovalRequestsHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const status = c.req.query('status') || 'pending';
    let query = db.from('approval_requests')
      .select('*, requester:requested_by(id, email, name), reviewer:reviewed_by(id, email, name)')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false });
    if (status !== 'all') query = query.eq('status', status);
    const { data, error } = await query;
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json(data || []);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function approveApprovalRequestHandler(c) {
  try {
    const requestId = c.req.param('requestId');
    const orgId = c.req.param('org_id');
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { review_note } = await c.req.json();

    const { data: request } = await db.from('approval_requests').select('*').eq('id', requestId).single();
    if (!request) return errorResponse(c, 'NOT_FOUND', { message: 'Request not found' });
    if (request.status !== 'pending') return errorResponse(c, 'INVALID_INPUT', { message: 'Request already ' + request.status });

    // Execute the approved action
    if (request.entity_type === 'transaction' && request.action_type === 'create' && request.payload) {
      const { data: txn } = await db.from('transactions').insert({
        business_id: orgId,
        organization_id: orgId,
        ...request.payload,
      }).select().single();
      if (!txn) throw new Error('Failed to create transaction');
    }

    const data = await updateApprovalStatus(db, requestId, user, 'approved', review_note);
    return c.json(data);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function rejectApprovalRequestHandler(c) {
  try {
    const requestId = c.req.param('requestId');
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { review_note } = await c.req.json();
    const data = await updateApprovalStatus(db, requestId, user, 'rejected', review_note);
    return c.json(data);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}