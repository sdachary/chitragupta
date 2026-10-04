import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';
import { OrganizationSchema, InvitePartnerSchema } from "../../utils/schemas.js";

export async function getOrganizationsHandler(c) {
  const user = c.get('user');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const { data, error } = await db
    .from('business_members')
    .select('*, business:business_id(id, name, status, subscription_tier, trial_end, created_at, silent_partner_enabled, shop_enabled)')
    .eq('user_id', user.userId);

  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

  const organizations = data.map(m => ({
    id: m.business.id,
    name: m.business.name,
    status: m.business.status,
    subscriptionTier: m.business.subscription_tier,
    trialEnd: m.business.trial_end || null,
    silentPartnerEnabled: m.business.silent_partner_enabled || false,
    shopEnabled: m.business.shop_enabled !== false,
    role: m.role,
    membershipId: m.id,
    joinedAt: m.created_at
  }));

  return c.json({ organizations });
}

export async function createOrganizationHandler(c) {
  try {
    const user = c.get('user');
    const body = await c.req.json();
    const { name } = OrganizationSchema.parse(body);
    const db = getSupabaseAdmin(c.env);

    if (!db) return errorResponse(c, 'INTERNAL_ERROR', { message: 'SERVER_CONFIG_ERROR' });

    const { data, error } = await db
      .from('businesses')
      .insert({ name, owner_id: user.userId, status: 'active', subscription_tier: 'FREE' })
      .select()
      .single();

    if (error) throw error;

    await db.from('business_members').insert({
      business_id: data.id,
      organization_id: data.id,
      user_id: user.userId,
      member_name: user.name || 'Owner',
      role: 'OWNER',
      ownership_percentage: 100
    });

    return c.json(data, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getOrganizationHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const org = c.get('organization');
    if (!org) return errorResponse(c, 'NOT_FOUND', { message: 'Organization not found' });
    const { data: members, error } = await db.from('business_members').select('*').eq('business_id', orgId);
    if (error) throw error;
    org.members = members || [];
    return c.json(org);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function updateOrganizationHandler(c) {
  try {
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { error } = await db
      .from('businesses')
      .update({ ...body, updated_at: new Date().toISOString() })
      .eq('id', c.get('organizationId'));

    if (error) throw error;
    await logAudit(c, 'update_org', 'organization', c.get('organizationId'), null, body);
    return c.json({ success: true });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function deleteOrganizationHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    await db.from('business_members').delete().eq('business_id', orgId);
    await db.from('transactions').delete().eq('business_id', orgId);
    await db.from('services').delete().eq('business_id', orgId);
    await db.from('businesses').delete().eq('id', orgId);

    await logAudit(c, 'delete_org', 'organization', orgId);
    return c.json({ success: true });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getMembersHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data: members, error } = await db
    .from('business_members')
    .select('*')
    .eq('business_id', orgId);

  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json({ members: members || [] });
}

export async function updateMemberHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const memberId = c.req.param('memberId');
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { error } = await db
      .from('business_members')
      .update({ ...body, updated_at: new Date().toISOString() })
      .eq('id', memberId)
      .eq('business_id', orgId);

    if (error) throw error;
    return c.json({ success: true });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function invitePartnerHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const user = c.get('user');
    const body = InvitePartnerSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    let userId = null;
    if (!body.is_silent) {
      if (!body.email) return errorResponse(c, 'INVALID_INPUT', { message: 'Email is required for non-silent partners' });
      const { data: userRecord } = await db.from('users').select('id').eq('email', body.email).maybeSingle();
      if (userRecord) {
        userId = userRecord.id;
      } else {
        const inviteCode = crypto.randomUUID();
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
        const { error: inviteError } = await db.from('organization_invites').insert({ business_id: orgId, organization_id: orgId, code: inviteCode, email: body.email, role: body.role || 'MEMBER', expires_at: expiresAt });
        if (inviteError) return errorResponse(c, 'INTERNAL_ERROR', { message: inviteError.message });

        const origin = new URL(c.req.url).origin;
        const { sendEmail } = await import('../../utils/email.js');
        sendEmail(c.env, {
          to: body.email,
          subject: "You've been invited to join a business on Chitragupta",
          html: `<p>You've been invited to join <strong>${c.get('organization').name || 'a business'}</strong> on Chitragupta as ${body.role || 'MEMBER'}.</p><p>Create your account to accept: <a href="${origin}/signup.html?invite=${inviteCode}">${origin}/signup.html?invite=${inviteCode}</a></p>`,
        });

        return c.json({ message: `Invitation sent to ${body.email}. They'll need to create an account to join.`, invited: true }, 201);
      }
    }

    const { data: existingMembers } = await db.from('business_members').select('ownership_percentage').eq('organization_id', orgId);
    const currentTotal = existingMembers?.reduce((sum, m) => sum + Number(m.ownership_percentage), 0) || 0;
    if (currentTotal + Number(body.ownership) > 100) {
      return errorResponse(c, 'INVALID_INPUT', { message: `Adding this partner would make total ownership ${currentTotal + Number(body.ownership)}% (currently ${currentTotal}%). Maximum allowed is 100%.` });
    }

    const { data, error } = await db.from('business_members').insert({
      business_id: orgId, user_id: userId,
      member_name: body.partnerName, role: body.role || 'MEMBER',
      ownership_percentage: body.ownership, is_silent: body.is_silent || false,
      gstin: body.gstin || null
    }).select().single();

    if (!error) {
      const ipAddr = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || '127.0.0.1';
      const ua = c.req.header('user-agent') || '';
      await db.from('consent_records').insert({
        user_id: user.userId,
        feature: 'partner_data',
        granted: true,
        ip_address: ipAddr,
        user_agent: ua,
      }).catch(() => {});
    }

    return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json(data);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
