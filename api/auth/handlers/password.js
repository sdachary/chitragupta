import { z } from 'zod';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { ForgotPasswordSchema } from '../../utils/schemas.js';
import { isHoneypotSubmission } from '../../utils/honeypot.js';
import { localForgetPassword, localSignOut } from './better-auth.js';

export async function recoverHandler(c) {
  try {
    const raw = await c.req.json();
    // Honeypot: bots POST the hidden `website` field — swallow server-side.
    if (isHoneypotSubmission(raw)) {
      return c.json({ success: true, message: 'Recovery email sent if account exists' });
    }
    const { email } = ForgotPasswordSchema.parse(raw);
    const baRes = await localForgetPassword(c.env, email);
    if (!baRes.ok) return errorResponse(c, 'INTERNAL_ERROR', { message: baRes.data?.message || baRes.data?.error?.message || 'Failed to send recovery email' });
    return c.json({ success: true, message: 'Recovery email sent if account exists' });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

// POST /api/auth/reset-password { newPassword, token } — completes the reset
// started by recoverHandler. Uses local auth now.
export async function resetConfirmHandler(c) {
  try {
    const { newPassword, token } = await c.req.json();
    if (!newPassword || !token) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'New password and token are required.' });
    }
    // Local auth reset: delegate to the same handler the /api/auth router uses.
    const { handleAuth } = await import('../../utils/auth-local.js');
    const request = new Request('https://chitragupta.vayalabs.in/api/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPassword, token }),
    });
    const res = await handleAuth(request, c.env);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return errorResponse(c, 'INVALID_INPUT', { message: data.message || 'Invalid or expired reset link.' });
    }
    return c.json({ success: true, message: 'Password updated.' });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}