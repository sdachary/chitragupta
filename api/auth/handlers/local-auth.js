// Local auth API wrappers — the shared Better-Auth service was decommissioned
// 2026-12-01. Sessions are opaque tokens stored hashed in chitragupta.sessions;
// there is no JWT and no signing secret.

import {
  createUser,
  createSession,
  getSession,
  deleteSession,
  deleteSessionByRefreshToken,
  rotateSession,
  getUserByAuthId,
  getUserByEmail,
  getUserById,
  getUserMemberships,
  verifyAuth as localVerifyAuth,
  verifyPassword,
  hashPassword,
  issueMagicLink,
  verifyMagicLink,
  sendVerificationEmail,
  sendPasswordResetEmail,
  pgQuery,
} from '../../utils/auth-local.js';

const APP = 'chitragupta';

export async function localSignUp(env, email, password, fullName) {
  const result = await createUser(env, { email, name: fullName, password });
  if (!result) {
    return { ok: false, status: 409, data: { message: 'Email already registered. Please login.' } };
  }
  const session = await createSession(env, result.id);
  return {
    ok: true,
    status: 200,
    data: {
      user: { id: result.id, email: result.email, name: result.name, app: APP },
      token: session.token,
      refreshToken: session.refreshToken,
    },
  };
}

export async function localSignIn(env, email, password) {
  const user = await getUserByEmail(env, email);
  if (!user.ok || !user.data) {
    return { ok: false, status: 401, data: { message: 'Invalid email or password' } };
  }

  const cred = await pgQuery(env, 'user_credentials', { params: { 'user_id': `eq.${user.data.id}`, 'limit': '1' }, single: true });
  if (!cred.ok || !cred.data || !(await verifyPassword(cred.data, password))) {
    return { ok: false, status: 401, data: { message: 'Invalid email or password' } };
  }

  const session = await createSession(env, user.data.id);
  return {
    ok: true,
    status: 200,
    data: {
      user: { id: user.data.id, email: user.data.email, name: user.data.name, app: APP },
      token: session.token,
      refreshToken: session.refreshToken,
    },
  };
}

// Rotates the session: the refresh token is single-use, the old row is deleted
// and a new access + refresh pair is minted (KAN-124).
export async function localRefresh(env, refreshToken) {
  const rotated = await rotateSession(env, refreshToken);
  if (!rotated) return { ok: false, status: 401, data: { message: 'Invalid or expired session' } };

  const user = await getUserById(env, rotated.userId);
  if (!user.ok || !user.data) return { ok: false, status: 401, data: { message: 'User not found' } };

  const { data: memberData } = await getUserMemberships(env, user.data.id);
  if (!memberData || memberData.length === 0) return { ok: false, status: 401, data: { message: 'No organization access' } };

  return {
    ok: true,
    status: 200,
    data: {
      token: rotated.token,
      refreshToken: rotated.refreshToken,
      session: { token: rotated.token },
      user: { id: user.data.id, email: user.data.email, name: user.data.name, app: APP },
    },
  };
}

export async function localForgetPassword(env, email) {
  const user = await getUserByEmail(env, email);
  if (user.ok && user.data) {
    await sendPasswordResetEmail(env, user.data.email, user.data.name);
  }
  // Always the same answer: the response must not reveal whether an account exists.
  return { ok: true, status: 200, data: { success: true } };
}

export async function localSendVerification(env, user) {
  const sent = await sendVerificationEmail(env, user);
  return { ok: true, status: 200, data: { sent } };
}

export async function localSignOut(env, token, refreshToken) {
  await deleteSession(env, token);
  await deleteSessionByRefreshToken(env, refreshToken);
  return { ok: true, status: 200, data: { success: true } };
}

export async function localSession(env, token) {
  const session = await getSession(env, token);
  if (!session) return { ok: false, status: 401, data: { valid: false } };

  const user = await getUserById(env, session.userId);
  return { ok: true, status: 200, data: { valid: true, user: user.data, app: APP } };
}

export function isAdultDob(dob) {
  const d = new Date(`${dob}T00:00:00`);
  if (Number.isNaN(d.getTime())) return false;
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - 18);
  return d <= cutoff;
}
