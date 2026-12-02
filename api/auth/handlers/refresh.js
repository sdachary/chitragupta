import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';
import { readRefreshCookie } from '../../utils/auth-local.js';
import { localRefresh } from './local-auth.js';
import { setAuthCookies } from '../cookies.js';
import { lookupUserByAuthId, getUserMemberships } from './user-lookup.js';

export async function refreshHandler(c) {
  try {
    // The browser sends the refresh token in its HttpOnly cookie; an API
    // client may pass it in the body. The cookie wins when both are present.
    const body = await c.req.json().catch(() => ({}));
    const refreshToken = readRefreshCookie(c.req.header('Cookie') || '') || body.refreshToken;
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

    const newToken = baData.token || baData.session?.token || null;
    const newRefreshToken = baData.refreshToken || null;

    // The refreshed token replaces the session cookie — the old cookie is
    // HttpOnly, so only the server can swap it. The old refresh token died
    // with the old session row (KAN-124).
    setAuthCookies(c, newToken, newRefreshToken);

    return c.json({
      token: newToken,
      refreshToken: newRefreshToken,
      userId: userData.id,
      organizationId: memberData[0].workspace_id,
    });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
