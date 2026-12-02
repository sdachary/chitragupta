import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';
import { setSessionCookie } from '../../utils/auth-local.js';
import { localRefresh } from './better-auth.js';
import { lookupUserByAuthId, getUserMemberships } from './user-lookup.js';

export async function refreshHandler(c) {
  try {
    const { refreshToken } = await c.req.json();
    if (!refreshToken) return errorResponse(c, 'INVALID_INPUT', { message: 'Refresh token required' });

    const baRes = await localRefresh(c.env, refreshToken);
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

    // The refreshed token replaces the session cookie — the old cookie is
    // HttpOnly, so only the server can swap it.
    const headers = new Headers();
    setSessionCookie(headers, newToken);
    c.header('Set-Cookie', headers.get('Set-Cookie'));

    return c.json({
      token: newToken,
      refreshToken: newToken,
      userId: userData.id,
      organizationId: memberData[0].workspace_id,
    });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}