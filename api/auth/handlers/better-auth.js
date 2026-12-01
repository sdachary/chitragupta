// Local Auth API wrappers — replaces Better-Auth service (decommissioned 2026-12-01).
// All calls use local auth module (JWT + Supabase).

import {
  createUser,
  createSession,
  getSession,
  deleteSession,
  verifyLocalToken,
  getUserByAuthId,
  getUserByEmail,
  getUserMemberships,
  verifyAuth as localVerifyAuth,
  handleAuth as localHandleAuth,
  verifyPassword,
  hashPassword,
  issueMagicLink,
  verifyMagicLink,
} from '../../utils/auth-local.js';

const APP = 'chitragupta';

export async function localSignUp(env, email, password, fullName) {
  const result = await createUser(env, { email, name: fullName, password });
  if (!result) {
    return { ok: false, status: 409, data: { message: 'Email already registered. Please login.' } };
  }
  const token = await createSession(env, result.id);
  return {
    ok: true,
    status: 200,
    data: { user: { id: result.id, email: result.email, name: result.name, app: 'chitragupta' }, token },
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
  
  const token = await createSession(env, user.data.id);
  return {
    ok: true,
    status: 200,
    data: { user: { id: user.data.id, email: user.data.email, name: user.data.name, app: 'chitragupta' }, token },
  };
}

export async function localRefresh(env, token) {
  const payload = await verifyLocalToken(token);
  if (!payload) return { ok: false, status: 401, data: { message: 'Invalid or expired session' } };
  
  const user = await getUserById(env, payload.sub);
  if (!user.ok || !user.data) return { ok: false, status: 401, data: { message: 'User not found' } };
  
  const { data: memberData } = await getUserMemberships(env, user.data.id);
  if (!memberData || memberData.length === 0) return { ok: false, status: 401, data: { message: 'No organization access' } };
  
  const newToken = await createSession(env, user.data.id);
  return { ok: true, status: 200, data: { token: newToken, session: { token: newToken } } };
}

export async function localForgetPassword(env, email) {
  const user = await getUserByEmail(env, email);
  if (user.ok && user.data) {
    await issueMagicLink(env, user.data.email, 'reset');
  }
  return { ok: true, status: 200, data: { success: true } };
}

export async function localSignOut(env, token) {
  await deleteSession(env, token);
  return { ok: true, status: 200, data: { success: true } };
}

export async function localSession(env, token) {
  const session = await getSession(env, token);
  if (!session) return { ok: false, status: 401, data: { valid: false } };
  
  const user = await getUserById(env, session.userId);
  return { ok: true, status: 200, data: { valid: true, user: user.data, app: 'chitragupta' } };
}

// Supabase queries using service role
async function pgQuery(app, table, options = {}) {
  // This is a placeholder - in real implementation, we'd need env
  // For now, the actual implementation is in auth-local.js
  return { ok: false, status: 500, data: { message: 'Use auth-local.js directly' } };
}

// Better-Auth compatibility shims were removed 2026-12-01: no callers remain.

export function isAdultDob(dob) {
  const d = new Date(`${dob}T00:00:00`);
  if (Number.isNaN(d.getTime())) return false;
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - 18);
  return d <= cutoff;
}