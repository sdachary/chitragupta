// Email verification (KAN-124).
//
// The verification token was issued on sign-up but never delivered, so
// `users.email_verified` stayed false for every account. Redeeming the token
// sets it — which is also what the ADMIN_EMAILS allow-list counts.
import { errorResponse } from '../../utils/errors.js';
import { redeemVerificationToken } from '../../utils/auth-local.js';
import { localSendVerification } from './local-auth.js';

// POST /api/auth/verify-email { token } — the link in the mail posts the
// token; a GET would let a link prefetch consume the single-use token.
export async function verifyEmailHandler(c) {
  try {
    const { token } = await c.req.json().catch(() => ({}));
    if (!token) return errorResponse(c, 'INVALID_INPUT', { message: 'Verification token required' });

    const verified = await redeemVerificationToken(c.env, token);
    if (!verified) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid or expired verification link.' });
    }
    return c.json({ success: true, verified: true });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

// POST /api/auth/send-verification — resend the verification mail to the
// signed-in user.
export async function sendVerificationHandler(c) {
  try {
    const user = c.get('user');
    if (!user) return errorResponse(c, 'UNAUTHORIZED', { message: 'Authentication required' });

    const res = await localSendVerification(c.env, { email: user.email, name: user.name });
    if (!res.ok) return errorResponse(c, 'INTERNAL_ERROR', { message: 'Failed to send the verification email' });
    return c.json({ success: true, sent: res.data?.sent !== false });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
