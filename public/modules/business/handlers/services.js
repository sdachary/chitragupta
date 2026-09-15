import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';

export async function getServicesHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('services').select('*').eq('business_id', orgId).order('created_at', { ascending: false });
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json({ services: data || [] });
}

export async function getServiceHandler(c) {
  const orgId = c.get('organizationId');
  const serviceId = c.req.param('serviceId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('services').select('*').eq('id', serviceId).eq('business_id', orgId).single();
  if (error || !data) return errorResponse(c, 'NOT_FOUND', { message: 'Service not found' });
  return c.json(data);
}

export async function createServiceHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data, error } = await db.from('services').insert({ business_id: orgId, name: body.name }).select().single();
    if (error) throw error;

    await logAudit(c, 'create', 'service', data.id);
    return c.json(data, 201);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function deleteServiceHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const serviceId = c.req.param('serviceId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { error } = await db.from('services').delete().eq('id', serviceId).eq('business_id', orgId);
    if (error) throw error;

    await logAudit(c, 'delete', 'service', serviceId);
    return c.json({ success: true });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function updateServiceHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const serviceId = c.req.param('serviceId');
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data, error } = await db.from('services').update({ ...body, updated_at: new Date().toISOString() }).eq('id', serviceId).eq('business_id', orgId).select().single();
    if (error) throw error;

    await logAudit(c, 'update', 'service', serviceId);
    return c.json(data);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function upsertOrgGstConfigHandler(c) {
  try {
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const orgId = c.get('organizationId');

    const { data: existing } = await db.from('organization_gst_config').select('*').eq('organization_id', orgId).maybeSingle();
    let result;
    if (existing) {
      const { data } = await db.from('organization_gst_config').update({ ...body, updated_at: new Date().toISOString() }).eq('organization_id', orgId).select().single();
      result = data;
    } else {
      const { data } = await db.from('organization_gst_config').insert({ organization_id: orgId, ...body }).select().single();
      result = data;
    }
    return c.json(result);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getOrgGstConfigHandler(c) {
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const orgId = c.get('organizationId');
  const { data } = await db.from('organization_gst_config').select('*').eq('organization_id', orgId).maybeSingle();
  return c.json(data || {});
}
