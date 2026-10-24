import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';
import { RegisterSchema, UpdateProfileSchema, OrgInviteSchema } from '../../utils/schemas.js';
import { z } from 'zod';

/** YYYY-MM-DD -> 18 or older today. Garbage is not an adult. */
function isAdultDob(dob) {
  const d = new Date(`${dob}T00:00:00`);
  if (Number.isNaN(d.getTime())) return false;
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - 18);
  return d <= cutoff;
}

async function calculateProviderStats(providers) {
  if (!providers?.length) return { total_earnings: 0, active: 0 };
  const earnings = providers.reduce((sum, p) => sum + (p.total_earnings || 0), 0);
  const active = providers.filter(p => p.status === 'active').length;
  return { total_earnings: earnings, active, inactive: providers.length - active };
}

async function calculateClientStats(clients) {
  if (!clients?.length) return { total_spent: 0, active: 0 };
  const spent = clients.reduce((sum, c) => sum + (c.total_spent || 0), 0);
  const active = clients.filter(c => c.status === 'active').length;
  return { total_spent: spent, active, inactive: clients.length - active };
}

export async function registerUserHandler(c) {
  try {
    const body = RegisterSchema.parse(await c.req.json());
    const { email, phone, name, date_of_birth } = body;
    // Same 18+ contract as signupHandler: empty passes (pre-DOB logins),
    // provided-but-minor 400s, the CHECK catches the rest.
    if (date_of_birth && !isAdultDob(date_of_birth)) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'You must be 18 or older to create an account.' });
    }
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: existing } = await db.from('users')
      .select('id, organization_id, role, name, email')
      .eq('email', email)
      .maybeSingle();

    let user;
    let isNewUser = false;

    if (existing) {
      user = existing;
    } else {
      isNewUser = true;
      const { data: newUser, error } = await db.from('users').insert({
        email,
        phone,
        name: name || email.split('@')[0],
        ...(date_of_birth ? { date_of_birth } : {}),
      }).select().single();

      if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });
      user = newUser;
    }

    return c.json({
      success: true,
      is_new: isNewUser,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        organization_id: user.organization_id,
        role: user.role
      },
      message: isNewUser
        ? 'Welcome to Chitragupta! Track all your finances in one place.'
        : 'Welcome back!'
    });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getMyProfileHandler(c) {
  const authUser = c.get('user');
  const userId = authUser.userId;
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const { data: user, error } = await db.from('users')
    .select('*')
    .eq('id', userId)
    .single();

  if (error || !user) {
    return errorResponse(c, 'NOT_FOUND', { message: 'User not found' });
  }

  return c.json({
    id: user.id,
    email: user.email,
    name: user.name,
    business_name: user.business_name,
    phone: user.phone,
    user_type: user.user_type,
    status: user.status,
    created_at: user.created_at
  });
}

export async function updateMyProfileHandler(c) {
  try {
    const userId = c.get('user');
    const body = UpdateProfileSchema.parse(await c.req.json());
    const db = getSupabase(c.env);

    const updates = {};
    if (body.name !== undefined) updates.name = body.name;
    if (body.phone !== undefined) updates.phone = body.phone;
    if (body.upi_id !== undefined) updates.upi_id = body.upi_id;
    if (body.pan !== undefined) updates.pan = body.pan;

    const { data, error } = await db.from('users')
      .update(updates)
      .eq('id', userId)
      .select()
      .single();

    if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

    try { await logAudit(c, 'update', 'user_settings', userId, null, updates); } catch { /* best-effort audit */ }
    return c.json({ success: true, user: data });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function listOrgUsersHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabase(c.env);

  const { data: users, error } = await db.from('users')
    .select('id, email, name, phone, user_type, status, created_at, upi_id')
    .eq('organization_id', orgId);

  if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

  const providers = users?.filter(u => u.user_type === 'karma_provider') || [];
  const clients = users?.filter(u => u.user_type === 'vishwakarma_client') || [];

  const providerStats = await calculateProviderStats(providers);
  const clientStats = await calculateClientStats(clients);

  return c.json({
    organization_id: orgId,
    total: users?.length || 0,
    providers: { count: providers.length, ...providerStats },
    clients: { count: clients.length, ...clientStats },
    users: users
  });
}

export async function inviteOrgUserHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = OrgInviteSchema.parse(await c.req.json());
    const { email, user_type } = body;
    const db = getSupabase(c.env);

    const { data: existing } = await db.from('users')
      .select('id, organization_id')
      .eq('email', email)
      .single();

    if (existing) {
      if (existing.organization_id) {
        return errorResponse(c, 'INVALID_INPUT', { message: 'User already belongs to another organization' });
      }
      await db.from('users').update({ organization_id: orgId }).eq('id', existing.id);
      try { await logAudit(c, 'update', 'member', existing.id, null, { organization_id: orgId }); } catch { /* best-effort audit */ }
    } else {
      const inviteToken = crypto.randomUUID();
      const { data: invite, error } = await db.from('user_invites').insert({
        organization_id: orgId,
        email,
        user_type,
        invite_token: inviteToken,
        expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
      }).select().single();

      if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

      try { await logAudit(c, 'invite', 'member', invite.id, null, { email, user_type }); } catch { /* best-effort audit */ }
      return c.json({
        success: true,
        invite_sent: true,
        invite_token: inviteToken,
        message: `Invitation sent to ${email}`
      });
    }

    return c.json({ success: true, user_linked: true });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function exportUserDataHandler(c) {
  try {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: profile } = await db.from('users').select('*').eq('id', user.userId).single();
    const { data: memberships } = await db.from('business_members').select('*, business:business_id(*)').eq('user_id', user.userId);
    const { data: transactions } = await db.from('transactions').select('*').in('business_id', memberships?.map(m => m.business_id) || []);
    const { data: auditLogs } = await db.from('audit_logs').select('*').eq('user_id', user.userId);

    return c.json({
      exportedAt: new Date().toISOString(),
      user: profile,
      memberships,
      transactions,
      auditLogs
    });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function deleteMyAccountHandler(c) {
  return c.json({
    error: 'DEPRECATED_ENDPOINT',
    message: 'Please use POST /api/v1/dpdp/erasure for DPDP-compliant account deletion with 48-hour delay and data export.'
  }, 400);
}

export async function getMonitoringErrorsHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await db.from('error_logs').select('*').eq('organization_id', orgId).gte('created_at', since).order('created_at', { ascending: false }).limit(20);
    if (error) return c.json({ count: 0, errors: [] });
    return c.json({ count: data?.length || 0, errors: data || [] });
  } catch {
    return c.json({ count: 0, errors: [] });
  }
}

export async function deactivateUserHandler(c) {
  const userId = c.req.param('userId');
  const db = getSupabase(c.env);

  const { error } = await db.from('users')
    .update({ status: 'deactivated' })
    .eq('id', userId);

  if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

  try { await logAudit(c, 'delete', 'user', userId, null, { status: 'deactivated' }); } catch { /* best-effort audit */ }
  return c.json({ success: true, message: 'User deactivated' });
}