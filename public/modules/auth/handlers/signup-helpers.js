// Signup pure helpers — extracted from signupHandler for testability.
import { errorResponse } from '../../utils/errors.js';

export async function associateUserWithAuth(db, existingUser, authUserId) {
  if (!existingUser) return null;
  await db.from('users').update({ auth_user_id: authUserId }).eq('id', existingUser.id);
  return existingUser;
}

export async function createUserRecord(db, email, fullName, authUserId, dateOfBirth) {
  const { data: newUser, error: userError } = await db.from('users').insert({
    email,
    name: fullName,
    auth_user_id: authUserId,
    ...(dateOfBirth ? { date_of_birth: dateOfBirth } : {}),
  }).select().single();
  if (userError) throw userError;
  return newUser;
}

export async function handleInviteCode(db, orgId, userId, fullName, invite) {
  if (!invite) return errorResponse(null, 'INVALID_INPUT', { message: 'Invalid invite code' });
  if (invite.expires_at && new Date(invite.expires_at) < new Date()) {
    return errorResponse(null, 'INVALID_INPUT', { message: 'Invite code expired' });
  }

  const organizationId = invite.business_id || invite.organization_id;
  await db.from('business_members').insert({
    business_id: organizationId,
    organization_id: organizationId,
    user_id: userId,
    member_name: fullName,
    role: invite.role || 'MEMBER',
    ownership_percentage: invite.role === 'OWNER' ? 100 : 0,
  });
  await db.from('organization_invites').delete().eq('id', invite.id);

  const { data: allOrgs } = await db.from('business_members').select('business_id, role').eq('user_id', userId);
  const organizations = allOrgs.map(o => ({ id: o.business_id, role: o.role }));
  const role = invite.role || 'MEMBER';

  return { organizationId, role, organizations };
}

export async function createBusinessAndMember(db, businessName, userId, fullName) {
  const { data: businessData, error: businessError } = await db.from('businesses').insert({
    name: businessName,
    owner_id: userId,
    status: 'active',
    subscription_tier: 'FREE',
  }).select().single();
  if (businessError) throw businessError;

  const organizationId = businessData.id;
  await db.from('business_members').insert({
    business_id: businessData.id,
    organization_id: businessData.id,
    user_id: userId,
    member_name: fullName,
    role: 'OWNER',
    ownership_percentage: 100,
  });

  const organizations = [{ id: businessData.id, role: 'OWNER' }];
  const role = 'OWNER';

  return { organizationId, role, organizations };
}

export function setAuthCookie(c, token) {
  if (token) {
    const cookieOpts = `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${7 * 86400}`;
    // Better-Auth /verify looks up the short token only; the signature is not
    // part of the session row token and makes every session check fail.
    const shortToken = token.split('.')[0];
    c.header('Set-Cookie', `chitragupta_token=${shortToken}; ${cookieOpts}`);
  }
}