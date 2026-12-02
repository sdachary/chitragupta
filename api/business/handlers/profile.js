import { z } from 'zod';
import { getSupabaseAdmin, getSupabase } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { ProfileSchema } from '../../utils/schemas.js';
import { logAudit } from '../../utils/audit-log.js';

// The shop profile.
//
// `merchant_profile` was left behind in the `bepara` schema by the
// 2026-11-29 fold (and holds zero rows), so every page that read it got a
// 404 and the onboarding wizard could not save. In the workspace model the
// profile IS the workspace plus the caller's membership plus the GST config —
// there is no separate merchant row to keep in sync.
export async function getProfileHandler(c) {
  const orgId = c.get('organizationId');
  const user = c.get('user');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const [wsRes, memberRes, gstRes] = await Promise.all([
    db.from('workspaces').select('id, name, status, subscription_tier, trial_end').eq('id', orgId).maybeSingle(),
    db.from('workspace_members').select('id, member_name, email, phone, role').eq('workspace_id', orgId).eq('user_id', user.userId).maybeSingle(),
    db.from('workspace_gst_config').select('gstin, business_name, address, state_code').eq('workspace_id', orgId).maybeSingle(),
  ]);

  if (wsRes.error) return errorResponse(c, 'INTERNAL_ERROR', { message: wsRes.error.message });

  const workspace = wsRes.data;
  const member = memberRes.data;
  const gst = gstRes.data;

  return c.json({
    profile: {
      workspace_id: orgId,
      shop_name: workspace?.name || '',
      owner_name: member?.member_name || user.name || '',
      email: member?.email || user.email || '',
      phone: member?.phone || '',
      role: member?.role || null,
      gstin: gst?.gstin || '',
      business_name: gst?.business_name || workspace?.name || '',
      address: gst?.address || '',
      state_code: gst?.state_code || '',
      subscription_tier: workspace?.subscription_tier || 'FREE',
      trial_end: workspace?.trial_end || null,
    },
  });
}

export async function updateProfileHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const user = c.get('user');
    const body = ProfileSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    if (body.shop_name) {
      const { error } = await db
        .from('workspaces')
        .update({ name: body.shop_name, updated_at: new Date().toISOString() })
        .eq('id', orgId);
      if (error) throw error;
    }

    // The owner details live on the caller's membership row.
    const memberPatch = {};
    if (body.owner_name) memberPatch.member_name = body.owner_name;
    if (body.email) memberPatch.email = body.email;
    if (body.phone !== undefined) memberPatch.phone = body.phone || null;
    if (Object.keys(memberPatch).length > 0) {
      const { error } = await db
        .from('workspace_members')
        .update({ ...memberPatch, updated_at: new Date().toISOString() })
        .eq('workspace_id', orgId)
        .eq('user_id', user.userId);
      if (error) throw error;
    }

    // The GST block is its own table (workspace_id is unique there).
    const gstPatch = {};
    if (body.gstin !== undefined) gstPatch.gstin = body.gstin || null;
    if (body.business_name !== undefined) gstPatch.business_name = body.business_name || null;
    if (body.address !== undefined) gstPatch.address = body.address || null;
    if (body.state_code !== undefined) gstPatch.state_code = body.state_code || null;
    if (Object.keys(gstPatch).length > 0) {
      const { error } = await db
        .from('workspace_gst_config')
        .upsert({ ...gstPatch, workspace_id: orgId, updated_at: new Date().toISOString() })
        .eq('workspace_id', orgId);
      if (error) throw error;
    }

    await logAudit(c, 'update', 'profile', orgId, null, body);
    return getProfileHandler(c);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
