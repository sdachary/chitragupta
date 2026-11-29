import { errorResponse } from '../../utils/errors.js';
import { getSupabaseAdmin, getSupabase } from '../../utils/supabase.js';
import { CAPABILITIES, VERTICALS, enabledCapabilities, overridesFor } from '../capabilities.js';

function describeWorkspace(vertical, overrides) {
  return {
    vertical,
    enabled: enabledCapabilities(vertical, overrides),
    available: Object.keys(CAPABILITIES),
  };
}

export async function getCapabilitiesHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data, error } = await db.from('workspaces')
      .select('vertical, capabilities').eq('id', orgId).single();
    if (error || !data) return errorResponse(c, 'NOT_FOUND', { message: 'Workspace not found.' });

    return c.json(describeWorkspace(data.vertical, data.capabilities));
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function updateCapabilitiesHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data, error } = await db.from('workspaces')
      .select('vertical, capabilities').eq('id', orgId).single();
    if (error || !data) return errorResponse(c, 'NOT_FOUND', { message: 'Workspace not found.' });

    const patch = {};

    if (body.vertical !== undefined) {
      if (!(body.vertical in VERTICALS)) {
        return errorResponse(c, 'INVALID_INPUT', { message: `Unknown vertical: ${body.vertical}` });
      }
      patch.vertical = body.vertical;
    }

    const vertical = patch.vertical || data.vertical;

    if (body.capabilities !== undefined) {
      if (!Array.isArray(body.capabilities)) {
        return errorResponse(c, 'INVALID_INPUT', { message: 'capabilities must be an array of names.' });
      }
      const unknown = body.capabilities.filter(name => !(name in CAPABILITIES));
      if (unknown.length) {
        return errorResponse(c, 'INVALID_INPUT', { message: `Unknown capabilities: ${unknown.join(', ')}` });
      }
      patch.capabilities = overridesFor(vertical, body.capabilities);
    }

    if (!Object.keys(patch).length) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Nothing to update.' });
    }

    const { data: updated, error: updateError } = await db.from('workspaces')
      .update(patch).eq('id', orgId).select('vertical, capabilities').single();
    if (updateError) throw updateError;

    return c.json(describeWorkspace(updated.vertical, updated.capabilities));
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
