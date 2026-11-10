import { z } from 'zod';
import { getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { SignupSchema } from '../../utils/schemas.js';
import {
  betterAuthSignUp,
  isAdultDob,
} from './better-auth.js';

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
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}