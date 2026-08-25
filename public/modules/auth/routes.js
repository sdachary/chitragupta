import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';
import { CacheService } from '../utils/cache-service.js';
import { errorResponse, validationErrorResponse } from '../utils/errors.js';
import { logAudit } from '../utils/audit-log.js';
import { LoginSchema, SignupSchema, ForgotPasswordSchema, SwitchOrgSchema, InviteSchema, OrganizationSchema, OrganizationUpdateSchema, TransactionSchema, BaseTransactionSchema, RegisterSchema, ServiceSchema, InvitePartnerSchema } from '../utils/schemas.js';
import { authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import { toPaise } from '../utils/crypto.js';
import { checkOrgLimit, subscriptionLimitCheck } from '../utils/subscription.js';
import { updateDynamicOwnership } from '../utils/ownership.js';
import { checkBudgetsAfterTransaction } from '../utils/budgets.js';

const BatchTransactionSchema = z.object({
  transactions: z.array(TransactionSchema).min(1, 'At least one transaction required').max(100, 'Max 100 transactions per batch'),
});

const CustomReportSchema = z.object({
  filters: z.object({
    dateRange: z.object({ start: z.string(), end: z.string() }).optional(),
    types: z.array(z.enum(['income', 'expense', 'investment', 'withdrawal', 'settlement'])).optional(),
    partners: z.array(z.string().uuid()).optional(),
    services: z.array(z.string().uuid()).optional(),
  }),
  groupBy: z.enum(['partner', 'service', 'month', 'type', 'none']).default('none'),
});

const BETTER_AUTH_URL = 'http://acharylab.140.245.227.176.nip.io/auth/v2';

async function betterAuthFetch(path, options = {}) {
  const url = `${BETTER_AUTH_URL}${path}`;
  const res = await fetch(url, {
    method: options.method || 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function betterAuthSignUp(email, password, name) {
  return betterAuthFetch('/sign-up/email', {
    body: { email, password, name, app: 'chitragupta' },
  });
}

async function betterAuthSignIn(email, password) {
  return betterAuthFetch('/sign-in/email', {
    body: { email, password },
  });
}

async function betterAuthRefresh(token) {
  return betterAuthFetch('/refresh', {
    headers: { 'Authorization': `Bearer ${token}` },
  });
}

async function betterAuthForgetPassword(email) {
  return betterAuthFetch('/forget-password', {
    body: { email, redirectTo: 'https://chitragupta.pages.dev/reset-password.html' },
  });
}

async function betterAuthSignOut(token) {
  return betterAuthFetch('/sign-out', {
    headers: { 'Authorization': `Bearer ${token}` },
  });
}

async function betterAuthSession(token) {
  return betterAuthFetch('/verify', {
    method: 'GET',
    headers: { 'Authorization': `Bearer ${token}` },
  });
}

async function lookupUserByAuthId(db, authUserId) {
  const { data } = await db.from('users').select('id, name, email, role, organization_id').eq('auth_user_id', authUserId).maybeSingle();
  return data;
}

async function getUserMemberships(db, userId) {
  const { data } = await db.from('business_members').select('business_id, role').eq('user_id', userId);
  return data || [];
}

export function registerAuthRoutes(app) {

  // ────────────────────────────────────────────────────────────────
  // SIGNUP — Create user via Better-Auth + create local user record
  // ────────────────────────────────────────────────────────────────

  app.post('/api/auth/signup', async (c) => {
    try {
      const body = SignupSchema.parse(await c.req.json());
      const { email, password, fullName, businessName, inviteCode } = body;
      const db = getSupabaseAdmin(c.env);
      if (!db) return errorResponse(c, 'INTERNAL_ERROR', { message: 'Service role key required' });

      // Check if user already exists locally
      let { data: existingUser } = await db.from('users').select('*').eq('email', email).maybeSingle();
      let authUserId;

      if (existingUser) {
        const { data: memberData } = await db.from('business_members').select('id').eq('user_id', existingUser.id).limit(1);
        if (memberData && memberData.length > 0) {
          return errorResponse(c, 'DUPLICATE_ENTRY', { message: 'Email already registered. Please login.' });
        }
      }

      // Create user in Better-Auth
      const baRes = await betterAuthSignUp(email, password, fullName);
      if (!baRes.ok) {
        if (baRes.status === 409 || baRes.data?.message?.includes('already')) {
          if (existingUser) {
            authUserId = existingUser.auth_user_id;
          } else {
            return errorResponse(c, 'CONFLICT', { message: 'Email already registered. Please login.' });
          }
        } else {
          return errorResponse(c, 'INTERNAL_ERROR', { message: baRes.data?.message || baRes.data?.error?.message || 'Failed to create auth user' });
        }
      } else {
        authUserId = baRes.data?.user?.id;
        if (!authUserId) {
          return errorResponse(c, 'INTERNAL_ERROR', { message: 'Failed to get auth user ID' });
        }

        if (!existingUser) {
          const { data: newUser, error: userError } = await db.from('users').insert({
            email,
            name: fullName,
            auth_user_id: authUserId,
          }).select().single();
          if (userError) throw userError;
          existingUser = newUser;
        } else {
          await db.from('users').update({ auth_user_id: authUserId }).eq('id', existingUser.id);
        }
      }

      let organizationId;
      let role = 'MEMBER';
      let organizations = [];

      if (inviteCode) {
        const { data: invite } = await db.from('organization_invites').select('*, organization:businesses(*)').eq('code', inviteCode).single();
        if (!invite) return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid invite code' });
        if (invite.expires_at && new Date(invite.expires_at) < new Date()) return errorResponse(c, 'INVALID_INPUT', { message: 'Invite code expired' });

        organizationId = invite.business_id || invite.organization_id;
        await db.from('business_members').insert({ business_id: organizationId, organization_id: organizationId, user_id: existingUser.id, member_name: fullName, role: invite.role || 'MEMBER', ownership_percentage: invite.role === 'OWNER' ? 100 : 0 });
        await db.from('organization_invites').delete().eq('id', invite.id);
        role = invite.role || 'MEMBER';

        const { data: allOrgs } = await db.from('business_members').select('business_id, role').eq('user_id', existingUser.id);
        organizations = allOrgs.map(o => ({ id: o.business_id, role: o.role }));
      } else if (businessName) {
        const { data: businessData, error: businessError } = await db.from('businesses').insert({ name: businessName, owner_id: existingUser.id, status: 'active', subscription_tier: 'FREE' }).select().single();
        if (businessError) throw businessError;
        organizationId = businessData.id;
        await db.from('business_members').insert({ business_id: businessData.id, organization_id: businessData.id, user_id: existingUser.id, member_name: fullName, role: 'OWNER', ownership_percentage: 100 });
        role = 'OWNER';
        organizations = [{ id: businessData.id, role: 'OWNER' }];
      } else {
        return errorResponse(c, 'INVALID_INPUT', { message: 'Business name or invite code required' });
      }

      // Use session from signup
      const token = baRes.data?.session?.token || null;
      const refreshToken = baRes.data?.session?.token || null;

      if (token) {
        const cookieOpts = `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${7 * 86400}`;
        c.header('Set-Cookie', `chitragupta_token=${token}; ${cookieOpts}`);
      }

      return c.json({
        userId: existingUser.id,
        organizationId,
        organizations,
        role,
        token,
        refreshToken,
      }, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // LOGIN — Authenticate via Better-Auth, return local user info
  // ────────────────────────────────────────────────────────────────

  app.post('/api/auth/login', async (c) => {
    try {
      const body = await c.req.json();
      const { email, password } = LoginSchema.parse(body);

      // Authenticate via Better-Auth
      const baRes = await betterAuthSignIn(email, password);
      if (!baRes.ok) {
        return errorResponse(c, 'UNAUTHORIZED', { message: baRes.data?.message || baRes.data?.error?.message || 'Invalid email or password' });
      }

      const baData = baRes.data;
      const authUserId = baData?.user?.id;
      if (!authUserId) return errorResponse(c, 'UNAUTHORIZED', { message: 'Authentication failed' });

      if (baData.user?.app && baData.user.app !== 'chitragupta') {
        return errorResponse(c, 'UNAUTHORIZED', { message: `Access denied: this account is not registered with chitragupta.` });
      }

      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      // Look up local user by email
      let userData = await lookupUserByAuthId(db, authUserId);

      // Fallback: match by email and link
      if (!userData) {
        const { data: byEmail } = await db.from('users').select('*').eq('email', email).maybeSingle();
        if (byEmail) {
          await db.from('users').update({ auth_user_id: authUserId }).eq('id', byEmail.id);
          userData = byEmail;
        }
      }

      if (!userData) {
        return errorResponse(c, 'UNAUTHORIZED', { message: 'User profile not found. Please sign up first.' });
      }

      const memberData = await getUserMemberships(db, userData.id);
      if (!memberData || memberData.length === 0) {
        return errorResponse(c, 'UNAUTHORIZED', { message: 'User has no organization access' });
      }

      const organizations = memberData.map(m => ({ id: m.business_id, role: m.role }));
      const defaultOrg = organizations[0];
      const token = baData.token || baData.session?.token || null;

      const ipAddress = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For');
      const userAgent = c.req.header('User-Agent');
      try { await db.from('audit_logs').insert({
        organization_id: defaultOrg.id,
        user_id: userData.id,
        action: 'login',
        entity_type: 'user',
        entity_id: userData.id,
        ip_address: ipAddress || null,
        user_agent: userAgent || null,
      }); } catch (_) {}

      const cookieOpts = `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${7 * 86400}`;
      c.header('Set-Cookie', `chitragupta_token=${token}; ${cookieOpts}`);

      return c.json({
        userId: userData.id,
        authUserId,
        organizationId: defaultOrg.id,
        organizations,
        role: defaultOrg.role,
        token,
        refreshToken: token,
        user: baData.user,
      });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'UNAUTHORIZED', { message: e.message || 'Unknown authentication error' });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // REFRESH — Exchange session token for new Better-Auth session
  // ────────────────────────────────────────────────────────────────

  app.post('/api/auth/refresh', async (c) => {
    try {
      const { refreshToken } = await c.req.json();
      if (!refreshToken) return errorResponse(c, 'INVALID_INPUT', { message: 'Refresh token required' });

      const baRes = await betterAuthRefresh(refreshToken);
      if (!baRes.ok) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid or expired session' });

      const baData = baRes.data;
      const authUserId = baData?.user?.id;
      if (!authUserId) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid session' });

      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const userData = await lookupUserByAuthId(db, authUserId);
      if (!userData) return errorResponse(c, 'UNAUTHORIZED', { message: 'User not found' });

      const memberData = await getUserMemberships(db, userData.id);
      if (!memberData || memberData.length === 0) return errorResponse(c, 'UNAUTHORIZED', { message: 'No organization access' });

      const newToken = baData.token || baData.session?.token || refreshToken;

      return c.json({
        token: newToken,
        refreshToken: newToken,
        userId: userData.id,
        organizationId: memberData[0].business_id,
      });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // FORGOT PASSWORD — Send recovery email via Better-Auth
  // ────────────────────────────────────────────────────────────────

  app.post('/api/auth/recover', async (c) => {
    try {
      const { email } = ForgotPasswordSchema.parse(await c.req.json());
      const baRes = await betterAuthForgetPassword(email);
      if (!baRes.ok) return errorResponse(c, 'INTERNAL_ERROR', { message: baRes.data?.message || baRes.data?.error?.message || 'Failed to send recovery email' });
      return c.json({ success: true, message: 'Recovery email sent if account exists' });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // GET USER — Return current user info from Better-Auth session
  // ────────────────────────────────────────────────────────────────

  app.get('/api/auth/user', async (c) => {
    const authHeader = c.req.header('Authorization');
    if (!authHeader?.startsWith('Bearer ')) return errorResponse(c, 'UNAUTHORIZED', { message: 'Token required' });
    const token = authHeader.split(' ')[1];

    const baRes = await betterAuthSession(token);
    if (!baRes.ok) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid token' });
    return c.json(baRes.data);
  });

  // ────────────────────────────────────────────────────────────────
  // LOGOUT — Revoke Better-Auth session + audit log
  // ────────────────────────────────────────────────────────────────

  app.post('/api/auth/logout', async (c) => {
    try {
      const authHeader = c.req.header('Authorization');
      if (authHeader?.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        await betterAuthSignOut(token).catch(() => {});
      }
      await logAudit(c, 'logout', 'user', c.get('user')?.userId || 'unknown').catch(() => {});
      return c.json({ success: true });
    } catch (_e) {
      return c.json({ success: true });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // SWITCH ORG
  // ────────────────────────────────────────────────────────────────

  app.post('/api/v1/auth/switch-org', authMiddleware, async (c) => {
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
      }); } catch (_) {}

      return c.json({ organizationId, role: member.role });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // LIST ORGS
  // ────────────────────────────────────────────────────────────────

  app.get('/api/v1/auth/orgs', authMiddleware, async (c) => {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const orgIds = user.organizations.map(o => o.id);
    const { data: orgs } = await db.from('businesses').select('*').in('id', orgIds);
    const orgsWithRole = orgs.map(o => ({ ...o, role: user.organizations.find(uo => uo.id === o.id)?.role }));
    return c.json(orgsWithRole);
  });

  // ────────────────────────────────────────────────────────────────
  // INVITE
  // ────────────────────────────────────────────────────────────────

  app.post('/api/v1/auth/invite', authMiddleware, rbacMiddleware('canInviteMembers'), async (c, next) => {
    const user = c.get('user');
    const orgId = user.organizations?.[0]?.id || user.organizationId;
    c.set('organizationId', orgId);
    const limitErr = await subscriptionLimitCheck(c, 'members');
    if (limitErr) return limitErr;
    await next();
  }, async (c) => {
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
        }); } catch (_) {}
        return c.json({ message: 'User added to organization', userId: existingUser.id }, 201);
      }

      const inviteCode = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const { data, error } = await db.from('organization_invites').insert({ business_id: orgId, organization_id: orgId, code: inviteCode, email, role, expires_at: expiresAt }).select().single();
      if (error) throw error;

      try { await db.from('audit_logs').insert({
        organization_id: orgId,
        user_id: user.userId,
        action: 'invite',
        entity_type: 'member',
        new_values: { email, role },
      }); } catch (_) {}

      if (email) {
        const { sendEmail } = await import('../utils/email.js');
        sendEmail(c.env, {
          to: email,
          subject: "You've been invited to Chitragupta",
          html: `<p>You've been invited to join an organization on Chitragupta.</p><p>Create your account to accept: <a href="${new URL(c.req.url).origin}/signup.html?invite=${inviteCode}">${new URL(c.req.url).origin}/signup.html?invite=${inviteCode}</a></p>`,
        });
      }

      return c.json({ inviteCode, expiresAt, email }, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.post('/api/v1/auth/accept-invite', authMiddleware, async (c) => {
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
  });

  // ────────────────────────────────────────────────────────────────
  // LEGACY: ensure-auth-user (deprecated, Better-Auth handles this)
  // ────────────────────────────────────────────────────────────────

  app.post('/api/auth/ensure-auth-user', async (c) => {
    return c.json({ success: true });
  });

  // ────────────────────────────────────────────────────────────────
  // ORGANIZATION CRUD
  // ────────────────────────────────────────────────────────────────

  app.get('/api/v1/organizations', authMiddleware, async (c) => {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const orgIds = user.organizations.map(o => o.id);
    if (orgIds.length === 0) return c.json([]);
    const { data: orgs } = await db.from('businesses').select('*').in('id', orgIds);
    return c.json(orgs.map(o => ({ ...o, role: user.organizations.find(uo => uo.id === o.id)?.role })));
  });

  app.get('/api/v1/organizations/:org_id', authMiddleware, organizationContextMiddleware, async (c) => {
    try {
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const orgId = c.get('organizationId');
      const org = c.get('organization');
      if (!org) return errorResponse(c, 'NOT_FOUND', { message: 'Organization not found' });
      const { data: members, error } = await db.from('business_members').select('*').eq('business_id', orgId);
      if (error) throw error;
      org.members = members || [];
      return c.json(org);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.patch('/api/v1/organizations/:org_id', authMiddleware, rbacMiddleware('canManageSettings'), organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const body = OrganizationUpdateSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data } = await db.from('businesses').update({ ...body, updated_at: new Date().toISOString() }).eq('id', c.get('organizationId')).select().single();
      try { await logAudit(c, 'update', 'organization', c.get('organizationId'), null, data); } catch (_) {}
      return c.json(data);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.delete('/api/v1/organizations/:org_id', authMiddleware, rbacMiddleware('canDeleteOrg'), organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const orgId = c.get('organizationId');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      await db.from('business_members').delete().eq('business_id', orgId);
      await db.from('transactions').delete().eq('business_id', orgId);
      await db.from('businesses').delete().eq('id', orgId);
      try { await logAudit(c, 'delete', 'organization', orgId, null, null); } catch (_) {}
      return c.json({ success: true });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // The rest of the routes (transactions, partners, services, reports, settings, compliance, etc.)
  // remain unchanged, imported from their respective route modules.
}
