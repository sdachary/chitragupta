import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';
import { SwitchOrgSchema, InviteSchema, OrganizationUpdateSchema } from '../../utils/schemas.js';

export async function switchOrgHandler(c) {
  try {
    const body = await c.req.json();
    const { organizationId } = SwitchOrgSchema.parse(body);
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const hasAccess = user.organizations.some(o => o.id === organizationId);
    if (!hasAccess) return errorResponse(c, 'INSUFFICIENT_PERMISSION', { message: 'Access denied' });

    const { data: member } = await db.from('business_members').select('role').eq('business_id', organizationId).eq('user_id', user.userId).single();
    if (!member) return errorResponse(c, 'INSUFFICIENT_PERMISSION', { message: 'Not a member' });

    try { await db.from('audit_logs').insert({
      organization_id: organizationId,
      user_id: user.userId,
      action: 'switch_org',
      entity_type: 'organization',
      entity_id: organizationId,
      new_values: { role: member.role },
    }); } catch { /* best-effort audit */ }

    return c.json({ organizationId, role: member.role });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function listAuthOrgsHandler(c) {
  const user = c.get('user');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const orgIds = user.organizations.map(o => o.id);
  const { data: orgs } = await db.from('businesses').select('*').in('id', orgIds);
  const orgsWithRole = orgs.map(o => ({ ...o, role: user.organizations.find(uo => uo.id === o.id)?.role }));
  return c.json(orgsWithRole);
}

export async function inviteMemberHandler(c) {
  try {
    const user = c.get('user');
    const orgId = user.organizations?.[0]?.id || user.organizationId;
    if (!orgId) return errorResponse(c, 'BAD_REQUEST', { message: 'No organization selected. Switch to an organization first.' });
    const body = await c.req.json();
    const { email, role, memberName } = InviteSchema.parse(body);
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: existingUser } = await db.from('users').select('id').eq('email', email).maybeSingle();
    if (existingUser) {
      await db.from('business_members').insert({ business_id: orgId, organization_id: orgId, user_id: existingUser.id, member_name: memberName, role, ownership_percentage: role === 'OWNER' ? 100 : 0 });
      try { await db.from('audit_logs').insert({
        organization_id: orgId,
        user_id: user.userId,
        action: 'create',
        entity_type: 'member',
        entity_id: existingUser.id,
        new_values: { email, role, member_name: memberName },
      }); } catch { /* best-effort audit */ }
      return c.json({ message: 'User added to organization', userId: existingUser.id }, 201);
    }

    const inviteCode = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const { error } = await db.from('organization_invites').insert({ business_id: orgId, organization_id: orgId, code: inviteCode, email, role, expires_at: expiresAt }).select().single();
    if (error) throw error;

    try { await db.from('audit_logs').insert({
      organization_id: orgId,
      user_id: user.userId,
      action: 'invite',
      entity_type: 'member',
      new_values: { email, role },
    }); } catch { /* best-effort audit */ }

    if (email) {
      const { sendEmail } = await import('../../utils/email.js');
      sendEmail(c.env, {
        to: email,
        subject: "You've been invited to Chitragupta",
        html: `<p>You've been invited to join an organization on Chitragupta.</p><p>Create your account to accept: <a href="${new URL(c.req.url).origin}/signup.html?invite=${inviteCode}">${new URL(c.req.url).origin}/signup.html?invite=${inviteCode}</a></p>`,
      });
    }

    return c.json({ inviteCode, expiresAt, email }, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function acceptInviteHandler(c) {
  try {
    const user = c.get('user');
    const body = await c.req.json();
    const { code } = body;
    if (!code) return errorResponse(c, 'INVALID_INPUT', { message: 'Invite code required' });
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: invite } = await db.from('organization_invites').select('*').eq('code', code).maybeSingle();
    if (!invite) return errorResponse(c, 'NOT_FOUND', { message: 'Invalid or expired invite code' });
    if (invite.expires_at && new Date(invite.expires_at) < new Date()) return errorResponse(c, 'INVALID_INPUT', { message: 'Invite code expired' });
    if (invite.email && invite.email.toLowerCase() !== (user.email || '').toLowerCase()) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'This invite was sent to a different email address' });
    }

    const orgId = invite.business_id || invite.organization_id;
    const already = await db.from('business_members').select('id').eq('business_id', orgId).eq('user_id', user.userId).maybeSingle();
    if (!already?.data) {
      await db.from('business_members').insert({
        business_id: orgId, organization_id: orgId, user_id: user.userId,
        member_name: user.name || user.email?.split('@')[0] || 'Member',
        role: invite.role || 'MEMBER', ownership_percentage: invite.role === 'OWNER' ? 100 : 0
      });
    }
    await db.from('organization_invites').delete().eq('id', invite.id);

    return c.json({ message: 'Invitation accepted', organizationId: orgId, role: invite.role || 'MEMBER' });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function listOrganizationsHandler(c) {
  const user = c.get('user');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const orgIds = user.organizations.map(o => o.id);
  if (orgIds.length === 0) return c.json([]);
  const { data: orgs } = await db.from('businesses').select('*').in('id', orgIds);
  return c.json(orgs.map(o => ({ ...o, role: user.organizations.find(uo => uo.id === o.id)?.role })));
}

export async function updateOrganizationHandler(c) {
  try {
    const body = OrganizationUpdateSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data } = await db.from('businesses').update({ ...body, updated_at: new Date().toISOString() }).eq('id', c.get('organizationId')).select().single();
    try { await logAudit(c, 'update', 'organization', c.get('organizationId'), null, data); } catch { /* best-effort audit */ }
    return c.json(data);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function deleteOrganizationHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    await db.from('business_members').delete().eq('business_id', orgId);
    await db.from('transactions').delete().eq('business_id', orgId);
    await db.from('businesses').delete().eq('id', orgId);
    try { await logAudit(c, 'delete', 'organization', orgId, null, null); } catch { /* best-effort audit */ }
    return c.json({ success: true });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}