import { z } from 'zod';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { ForgotPasswordSchema } from '../../utils/schemas.js';
import { isHoneypotSubmission } from '../../utils/honeypot.js';
import { resetPasswordWithToken } from '../../utils/auth-local.js';
import { localForgetPassword } from './local-auth.js';

// POST /api/auth/recover { email } — mails a password-reset link. The answer
// is the same whether or not the account exists.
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
// started by recoverHandler. The token is single-use: redeeming it consumes it.
export async function resetConfirmHandler(c) {
  try {
    const { newPassword, token } = await c.req.json();
    if (!newPassword || !token) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'New password and token are required.' });
    }

    const result = await resetPasswordWithToken(c.env, token, newPassword);
    if (!result.ok) {
      return errorResponse(c, result.status === 400 ? 'INVALID_INPUT' : 'INTERNAL_ERROR', { message: result.message });
    }
    return c.json({ success: true, message: result.message });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
