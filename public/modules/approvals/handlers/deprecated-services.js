import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';

function addDeprecationHeaders(c) {
  c.header('Deprecation', 'true');
  c.header('Link', '</api/v1/organizations/:org_id/services>; rel="alternate"');
}

export async function listDeprecatedServicesHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('services').select('*').eq('workspace_id', orgId).eq('is_active', true);
    addDeprecationHeaders(c);
    return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json(data);
  } catch (e) {
    addDeprecationHeaders(c);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function createDeprecatedServiceHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('services').insert({ workspace_id: orgId, ...body }).select().single();
    addDeprecationHeaders(c);
    return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json(data, 201);
  } catch (e) {
    addDeprecationHeaders(c);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function deleteDeprecatedServiceHandler(c) {
  try {
    const serviceId = c.req.param('serviceId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { error } = await db.from('services').update({ is_active: false }).eq('id', serviceId);
    addDeprecationHeaders(c);
    return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json({ success: true });
  } catch (e) {
    addDeprecationHeaders(c);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}