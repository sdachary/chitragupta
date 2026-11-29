import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { LoginSchema } from '../../utils/schemas.js';
import {
  betterAuthSignIn,
} from './better-auth.js';
import {
  lookupUserByAuthId,
  getUserMemberships,
  auditLogin,
} from './user-lookup.js';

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

    const organizations = memberData.map(m => ({ id: m.workspace_id, role: m.role }));
    const defaultOrg = organizations[0];
    const token = baData.token || baData.session?.token || null;

    await auditLogin(db, userData.id, defaultOrg.id, c);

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
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'UNAUTHORIZED', { message: e.message || 'Unknown authentication error' });
  }
}