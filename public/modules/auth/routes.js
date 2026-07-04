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

async function gotrueRequest(env, path, options = {}) {
  const url = `${env.SUPABASE_URL}/auth/v1${path}`;
  const headers = {
    'apikey': env.SUPABASE_ANON_KEY || '',
    'Content-Type': 'application/json',
    ...options.headers,
  };
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  const res = await fetch(url, { method: options.method || 'POST', headers, body: options.body ? JSON.stringify(options.body) : undefined });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function gotrueSignup(env, email, password, fullName) {
  return gotrueRequest(env, '/signup', {
    method: 'POST',
    body: { email, password, data: { name: fullName } },
  });
}

async function gotrueLogin(env, email, password) {
  return gotrueRequest(env, '/token?grant_type=password', {
    method: 'POST',
    body: { email, password },
  });
}

async function gotrueRefresh(env, refreshToken) {
  return gotrueRequest(env, '/token?grant_type=refresh_token', {
    method: 'POST',
    body: { refresh_token: refreshToken },
  });
}

async function gotrueRecover(env, email) {
  return gotrueRequest(env, '/recover', {
    method: 'POST',
    body: { email },
  });
}

async function gotrueLogout(env, token) {
  return gotrueRequest(env, '/logout', {
    method: 'POST',
    token,
  });
}

async function gotrueUser(env, accessToken) {
  return gotrueRequest(env, '/user', {
    method: 'GET',
    token: accessToken,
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
  // SIGNUP — Create user in GoTrue + create local user record
  // ────────────────────────────────────────────────────────────────

  app.post('/api/auth/signup', async (c) => {
    try {
      const body = SignupSchema.parse(await c.req.json());
      const { email, password, fullName, businessName, inviteCode } = body;
      const db = getSupabaseAdmin(c.env);
      if (!db) return errorResponse(c, 'INTERNAL_ERROR', { message: 'Service role key required' });

      // Check if user already exists locally
      let { data: existingUser } = await db.from('users').select('*').eq('email', email).maybeSingle();
      let goTrueRes, authUserId;

      if (existingUser) {
        const { data: memberData } = await db.from('business_members').select('id').eq('user_id', existingUser.id).limit(1);
        if (memberData && memberData.length > 0) {
          return errorResponse(c, 'DUPLICATE_ENTRY', { message: 'Email already registered. Please login.' });
        }
        // User exists locally but no org — create GoTrue user
        goTrueRes = await gotrueSignup(c.env, email, password, fullName);
        if (!goTrueRes.ok && goTrueRes.status !== 409) {
          return errorResponse(c, 'INTERNAL_ERROR', { message: goTrueRes.data?.msg || 'Failed to create auth user' });
        }
        authUserId = goTrueRes.data?.user?.id;
        if (authUserId) {
          await db.from('users').update({ auth_user_id: authUserId }).eq('id', existingUser.id);
        }
      } else {
        // Create user in GoTrue via public signup (auto-confirmed)
        goTrueRes = await gotrueSignup(c.env, email, password, fullName);
        if (!goTrueRes.ok) {
          return errorResponse(c, 'INTERNAL_ERROR', { message: goTrueRes.data?.msg || 'Failed to create auth user' });
        }

        authUserId = goTrueRes.data?.user?.id;
        if (!authUserId) {
          return errorResponse(c, 'INTERNAL_ERROR', { message: 'Failed to get auth user ID' });
        }

        // Create local user record
        const { data: newUser, error: userError } = await db.from('users').insert({
          email,
          name: fullName,
          auth_user_id: authUserId,
        }).select().single();
        if (userError) throw userError;
        existingUser = newUser;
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

      // Use session from signup (GoTrue returns tokens in signup response)
      const token = goTrueRes.data?.access_token || null;
      const refreshToken = goTrueRes.data?.refresh_token || null;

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
  // LOGIN — Authenticate via GoTrue, return local user info
  // ────────────────────────────────────────────────────────────────

  app.post('/api/auth/login', async (c) => {
    try {
      const body = await c.req.json();
      const { email, password } = LoginSchema.parse(body);

      // Authenticate via GoTrue
      const gotrueRes = await gotrueRequest(c.env, '/token?grant_type=password', {
        body: { email, password },
      });
      if (!gotrueRes.ok) {
        return errorResponse(c, 'UNAUTHORIZED', { message: gotrueRes.data?.msg || gotrueRes.data?.error_description || 'Invalid email or password' });
      }

      const session = gotrueRes.data;
      const authUserId = session?.user?.id;
      if (!authUserId) return errorResponse(c, 'UNAUTHORIZED', { message: 'Authentication failed' });

      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      // Look up local user by auth_user_id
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
      c.header('Set-Cookie', `chitragupta_token=${session.access_token}; ${cookieOpts}`);

      return c.json({
        userId: userData.id,
        authUserId,
        organizationId: defaultOrg.id,
        organizations,
        role: defaultOrg.role,
        token: session.access_token,
        refreshToken: session.refresh_token,
        user: session.user,
      });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'UNAUTHORIZED', { message: e.message || 'Unknown authentication error' });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // REFRESH — Exchange refresh token for new GoTrue session
  // ────────────────────────────────────────────────────────────────

  app.post('/api/auth/refresh', async (c) => {
    try {
      const { refreshToken } = await c.req.json();
      if (!refreshToken) return errorResponse(c, 'INVALID_INPUT', { message: 'Refresh token required' });

      const gotrueRes = await gotrueRequest(c.env, '/token?grant_type=refresh_token', {
        body: { refresh_token: refreshToken },
      });
      if (!gotrueRes.ok) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid or expired refresh token' });

      const session = gotrueRes.data;
      const authUserId = session?.user?.id;
      if (!authUserId) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid session' });

      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const userData = await lookupUserByAuthId(db, authUserId);
      if (!userData) return errorResponse(c, 'UNAUTHORIZED', { message: 'User not found' });

      const memberData = await getUserMemberships(db, userData.id);
      if (!memberData || memberData.length === 0) return errorResponse(c, 'UNAUTHORIZED', { message: 'No organization access' });

      return c.json({
        token: session.access_token,
        refreshToken: session.refresh_token,
        userId: userData.id,
        organizationId: memberData[0].business_id,
      });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // FORGOT PASSWORD — Send recovery email via GoTrue
  // ────────────────────────────────────────────────────────────────

  app.post('/api/auth/recover', async (c) => {
    try {
      const { email } = ForgotPasswordSchema.parse(await c.req.json());
      const gotrueRes = await gotrueRequest(c.env, '/recover', {
        body: { email },
        headers: { 'X-Client-Info': 'chitragupta' },
      });
      if (!gotrueRes.ok) return errorResponse(c, 'INTERNAL_ERROR', { message: gotrueRes.data?.msg || 'Failed to send recovery email' });
      return c.json({ success: true, message: 'Recovery email sent if account exists' });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // GET USER — Return current user info from GoTrue session
  // ────────────────────────────────────────────────────────────────

  app.get('/api/auth/user', async (c) => {
    const authHeader = c.req.header('Authorization');
    if (!authHeader?.startsWith('Bearer ')) return errorResponse(c, 'UNAUTHORIZED', { message: 'Token required' });
    const token = authHeader.split(' ')[1];

    const gotrueRes = await gotrueRequest(c.env, '/user', { method: 'GET', token });
    if (!gotrueRes.ok) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid token' });
    return c.json(gotrueRes.data);
  });

  // ────────────────────────────────────────────────────────────────
  // LOGOUT — Revoke GoTrue session + audit log
  // ────────────────────────────────────────────────────────────────

  app.post('/api/auth/logout', async (c) => {
    try {
      const authHeader = c.req.header('Authorization');
      if (authHeader?.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        await gotrueRequest(c.env, '/logout', { method: 'POST', token }).catch(() => {});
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
    c.set('organizationId', user.organizationId);
    const limitErr = await subscriptionLimitCheck(c, 'members');
    if (limitErr) return limitErr;
    await next();
  }, async (c) => {
    try {
      const user = c.get('user');
      const body = await c.req.json();
      const { email, role, memberName } = InviteSchema.parse(body);
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: existingUser } = await db.from('users').select('id').eq('email', email).maybeSingle();
      if (existingUser) {
        await db.from('business_members').insert({ business_id: user.organizationId, organization_id: user.organizationId, user_id: existingUser.id, member_name: memberName, role, ownership_percentage: role === 'OWNER' ? 100 : 0 });
        try { await db.from('audit_logs').insert({
          organization_id: user.organizationId,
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
      const { data, error } = await db.from('organization_invites').insert({ business_id: user.organizationId, code: inviteCode, email, role, expires_at: expiresAt }).select().single();
      if (error) throw error;

      try { await db.from('audit_logs').insert({
        organization_id: user.organizationId,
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
          html: `<p>You've been invited to join an organization on Chitragupta.</p><p>Use invite code: <strong>${data.code}</strong></p><p>Sign up at: ${c.env.APP_URL || 'https://chitragupta.app'}</p>`,
        });
      }

      return c.json({ inviteCode: data.code, expiresAt: data.expires_at, email }, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // LEGACY: ensure-auth-user (for old forgot-password flow)
  // ────────────────────────────────────────────────────────────────

  app.post('/api/auth/ensure-auth-user', async (c) => {
    try {
      const { email } = ForgotPasswordSchema.parse(await c.req.json());
      const adminRes = await gotrueAdmin(c.env, '/admin/users');
      if (adminRes.ok) {
        const exists = adminRes.data?.users?.some(u => u.email === email);
        if (!exists) {
          await gotrueAdmin(c.env, '/admin/users', {
            method: 'POST',
            body: { email, password: crypto.randomUUID(), email_confirm: true },
          });
        }
      }
      return c.json({ success: true });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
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
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: members } = await db.from('business_members').select('*').eq('business_id', c.get('organizationId'));
    const org = c.get('organization');
    org.members = members;
    return c.json(org);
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
