import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';
import { isHoneypotSubmission } from '../../utils/honeypot.js';
import { LoginSchema, SignupSchema, ForgotPasswordSchema } from '../../utils/schemas.js';

/** YYYY-MM-DD -> 18 or older today. Garbage is not an adult. */
function isAdultDob(dob) {
  const d = new Date(`${dob}T00:00:00`);
  if (Number.isNaN(d.getTime())) return false;
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - 18);
  return d <= cutoff;
}

const BETTER_AUTH_URL = 'https://api.vayalabs.in/api/auth';

async function betterAuthFetch(path, options = {}) {
  const url = `${BETTER_AUTH_URL}${path}`;
  const res = await fetch(url, {
    method: options.method || 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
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
    body: { email, redirectTo: 'https://chitragupta.vayalabs.in/reset-password.html' },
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

export async function signupHandler(c) {
  try {
    const body = SignupSchema.parse(await c.req.json());
    const { email, password, fullName, businessName, inviteCode, dateOfBirth } = body;
    // DPDP: no guardian-consent flow exists, so signup is 18+. Empty means
    // "not provided" (the form always sends it); the users_adult_only CHECK
    // is the backstop for a direct API call.
    if (dateOfBirth && !isAdultDob(dateOfBirth)) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'You must be 18 or older to create an account.' });
    }
    const db = getSupabaseAdmin(c.env);
    if (!db) return errorResponse(c, 'INTERNAL_ERROR', { message: 'Service role key required' });

    let { data: existingUser } = await db.from('users').select('*').eq('email', email).maybeSingle();
    let authUserId;

    if (existingUser) {
      const { data: memberData } = await db.from('business_members').select('id').eq('user_id', existingUser.id).limit(1);
      if (memberData && memberData.length > 0) {
        return errorResponse(c, 'DUPLICATE_ENTRY', { message: 'Email already registered. Please login.' });
      }
    }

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
          ...(dateOfBirth ? { date_of_birth: dateOfBirth } : {}),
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
}

export async function loginHandler(c) {
  try {
    const body = await c.req.json();
    const { email, password } = LoginSchema.parse(body);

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

    let userData = await lookupUserByAuthId(db, authUserId);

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
    }); } catch { /* best-effort audit */ }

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
}

export async function refreshHandler(c) {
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
}

// POST /api/auth/reset-password { newPassword, token } — completes the reset
// started by recoverHandler. The old reset page posted to /auth/v2/*, a GoTrue
// leftover nothing serves; it goes to Better Auth like everything else here.
export async function resetConfirmHandler(c) {
  try {
    const { newPassword, token } = await c.req.json();
    if (!newPassword || !token) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'New password and token are required.' });
    }
    const baRes = await betterAuthFetch('/reset-password', { body: { newPassword, token } });
    if (!baRes.ok) {
      return errorResponse(c, 'INVALID_INPUT', { message: baRes.data?.message || 'Invalid or expired reset link.' });
    }
    return c.json({ success: true, message: 'Password updated.' });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function recoverHandler(c) {
  try {
    const raw = await c.req.json();
    // Honeypot: bots POST the hidden `website` field — swallow server-side.
    if (isHoneypotSubmission(raw)) {
      return c.json({ success: true, message: 'Recovery email sent if account exists' });
    }
    const { email } = ForgotPasswordSchema.parse(raw);
    const baRes = await betterAuthForgetPassword(email);
    if (!baRes.ok) return errorResponse(c, 'INTERNAL_ERROR', { message: baRes.data?.message || baRes.data?.error?.message || 'Failed to send recovery email' });
    return c.json({ success: true, message: 'Recovery email sent if account exists' });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getAuthUserHandler(c) {
  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return errorResponse(c, 'UNAUTHORIZED', { message: 'Token required' });
  const token = authHeader.split(' ')[1];

  const baRes = await betterAuthSession(token);
  if (!baRes.ok) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid token' });
  return c.json(baRes.data);
}

export async function logoutHandler(c) {
  try {
    const authHeader = c.req.header('Authorization');
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      await betterAuthSignOut(token).catch(() => {});
    }
    await logAudit(c, 'logout', 'user', c.get('user')?.userId || 'unknown').catch(() => {});
    return c.json({ success: true });
  } catch {
    return c.json({ success: true });
  }
}

export async function ensureAuthUserHandler(c) {
  return c.json({ success: true });
}