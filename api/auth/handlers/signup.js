import { z } from 'zod';
import { getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { SignupSchema } from '../../utils/schemas.js';
import {
  localSignUp,
  isAdultDob,
} from './local-auth.js';
import { sendVerificationEmail } from '../../utils/auth-local.js';
import {
  associateUserWithAuth,
  createUserRecord,
  handleInviteCode,
  createBusinessAndMember,
  setAuthCookie,
} from './signup-helpers.js';

export async function signupHandler(c) {
  try {
    const body = SignupSchema.parse(await c.req.json());
    const { email, password, fullName, businessName, inviteCode, dateOfBirth } = body;

    if (dateOfBirth && !isAdultDob(dateOfBirth)) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'You must be 18 or older to create an account.' });
    }
    const db = getSupabaseAdmin(c.env);
    if (!db) return errorResponse(c, 'INTERNAL_ERROR', { message: 'Service role key required' });

    let { data: existingUser } = await db.from('users').select('*').eq('email', email).maybeSingle();
    let authUserId;

    if (existingUser) {
      const { data: memberData } = await db.from('workspace_members').select('id').eq('user_id', existingUser.id).limit(1);
      if (memberData && memberData.length > 0) {
        return errorResponse(c, 'DUPLICATE_ENTRY', { message: 'Email already registered. Please login.' });
      }
    }

    const baRes = await localSignUp(c.env, email, password, fullName);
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

      // localSignUp already created the user in chitragupta.users
      // Just ensure auth_user_id is set (localSignUp does this)
      if (existingUser) {
        await associateUserWithAuth(db, existingUser, authUserId);
      }
      existingUser = { id: authUserId, email, name: fullName };
    }

    let organizationId;
    let role = 'MEMBER';
    let organizations = [];

    if (inviteCode) {
      const { data: invite } = await db.from('workspace_invites').select('*, organization:workspaces(*)').eq('code', inviteCode).single();
      const inviteResult = await handleInviteCode(db, inviteCode, existingUser.id, fullName, invite);
      if (inviteResult.error) return inviteResult;
      organizationId = inviteResult.organizationId;
      role = inviteResult.role;
      organizations = inviteResult.organizations;
    } else if (businessName) {
      const businessResult = await createBusinessAndMember(db, businessName, existingUser.id, fullName);
      organizationId = businessResult.organizationId;
      role = businessResult.role;
      organizations = businessResult.organizations;
    } else {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Business name or invite code required' });
    }

    const token = baRes.data?.token || null;
    const refreshToken = baRes.data?.refreshToken || null;

    setAuthCookie(c, token, refreshToken);

    // Send the verification mail — the token used to be issued and never
    // delivered, so nobody could ever confirm an address (KAN-124).
    await sendVerificationEmail(c.env, { email, name: fullName }).catch((e) => {
      console.error('[signup] verification email failed:', e?.message || e);
    });

    return c.json({
      userId: existingUser.id,
      organizationId,
      organizations,
      role,
      token,
      refreshToken,
      verificationEmailSent: true,
    }, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}