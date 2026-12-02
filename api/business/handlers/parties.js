import { z } from 'zod';
import { getSupabaseAdmin, getSupabase } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { PartySchema } from '../../utils/schemas.js';
import { logAudit } from '../../utils/audit-log.js';

// Customers and suppliers.
//
// The browser used to read and write `parties` straight from PostgREST as the
// anon role, so the list was always empty and every insert failed on the
// missing grant — and the insert had no workspace_id, so even with a grant it
// would have written a row belonging to no shop. It is a workspace table now,
// served by the API like everything else.
export async function listPartiesHandler(c) {
  const orgId = c.get('organizationId');
  const type = c.req.query('type');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  let query = db.from('parties').select('*').eq('workspace_id', orgId).order('created_at', { ascending: false });
  if (type === 'customer' || type === 'supplier') query = query.eq('type', type);

  const { data, error } = await query;
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json({ parties: data || [] });
}

export async function createPartyHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = PartySchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data, error } = await db
      .from('parties')
      .insert({
        workspace_id: orgId,
        name: body.name.trim(),
        phone: body.phone || null,
        gstin: body.gstin || null,
        pan: body.pan || null,
        type: body.type,
      })
      .select()
      .single();
    if (error) throw error;

    await logAudit(c, 'create', 'party', data.id, null, { name: data.name, type: data.type });
    return c.json(data, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getPartyHandler(c) {
  const orgId = c.get('organizationId');
  const partyId = c.req.param('partyId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const { data, error } = await db
    .from('parties')
    .select('*')
    .eq('id', partyId)
    .eq('workspace_id', orgId)
    .maybeSingle();
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  if (!data) return errorResponse(c, 'NOT_FOUND', { message: 'Party not found.' });
  return c.json({ party: data });
}

export async function updatePartyHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const partyId = c.req.param('partyId');
    const body = PartySchema.partial().parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data, error } = await db
      .from('parties')
      .update({
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
        ...(body.phone !== undefined ? { phone: body.phone || null } : {}),
        ...(body.gstin !== undefined ? { gstin: body.gstin || null } : {}),
        ...(body.pan !== undefined ? { pan: body.pan || null } : {}),
        ...(body.type !== undefined ? { type: body.type } : {}),
      })
      .eq('id', partyId)
      .eq('workspace_id', orgId)
      .select()
      .single();
    if (error) throw error;

    await logAudit(c, 'update', 'party', partyId, null, body);
    return c.json({ party: data });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function deletePartyHandler(c) {
  const orgId = c.get('organizationId');
  const partyId = c.req.param('partyId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const { error } = await db.from('parties').delete().eq('id', partyId).eq('workspace_id', orgId);
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

  await logAudit(c, 'delete', 'party', partyId, null, null);
  return c.json({ success: true });
}
