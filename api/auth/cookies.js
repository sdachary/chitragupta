// Hono helpers for the session cookies (KAN-124).
//
// The session lives in two HttpOnly cookies:
//   chitragupta_token   - the access token (7 days)
//   chitragupta_refresh - the refresh token (30 days), single-use
//
// Only the server can write or clear them, so the browser client never sees
// either value.
import { sessionCookie, refreshCookie, clearedCookies } from '../utils/auth-local.js';

export function setAuthCookies(c, token, refreshToken) {
  if (!token) return;
  c.header('Set-Cookie', sessionCookie(token));
  if (refreshToken) c.header('Set-Cookie', refreshCookie(refreshToken), { append: true });
}

export function clearAuthCookies(c) {
  for (const cookie of clearedCookies()) {
    c.header('Set-Cookie', cookie, { append: true });
  }
}
