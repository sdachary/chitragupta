// Local auth module for chitragupta — replaces Better-Auth service (decommissioned 2026-12-01).
// Uses Supabase (PostgREST) for user storage and DB-backed sessions.
// Cloudflare Workers compatible — uses Web Crypto API only.
//
// A session is an opaque random token stored hashed in chitragupta.sessions:
// sign-out revokes it and there is no signing secret to rotate or leak. The JWT
// path that used to live here (createLocalToken/verifyLocalToken, secret
// hardcoded in source) was never wired up — login issued an opaque token that
// the JWT verifier rejected, so every authenticated request 401'd (KAN-123).
//
// Each session carries two tokens: the access token (7 days, the `chitragupta_token`
// cookie) and the refresh token (30 days, the `chitragupta_refresh` cookie). Only
// their SHA-256 hashes are stored. Refreshing rotates both, so a refresh token
// is good for exactly one use (KAN-124).

import { sendEmail } from './email.js';

const APP = 'chitragupta';
const SESSION_EXPIRY = 7 * 86400; // access token: 7 days
const REFRESH_EXPIRY = 30 * 86400; // refresh token: 30 days
const COOKIE_NAME = 'chitragupta_token';
const REFRESH_COOKIE_NAME = 'chitragupta_refresh';

const enc = new TextEncoder();
const nowIso = () => new Date().toISOString();

function base64url(input) {
  let str;
  if (input instanceof Uint8Array) {
    let s = '';
    for (const b of input) s += String.fromCharCode(b);
    str = btoa(s);
  } else if (typeof input === 'string') {
    str = btoa(input);
  } else {
    str = btoa(JSON.stringify(input));
  }
  return str.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function hash(value) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hashPassword(password, salt = randomBytes(16).toString('hex'), iterations = 100_000) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations, hash: 'SHA-256' }, key, 256
  );
  return {
    salt,
    iterations,
    hash: [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join(''),
  };
}

export async function verifyPassword(row, password) {
  if (!row || !row.password_hash || !row.salt) return false;
  const computed = await hashPassword(password, row.salt, row.iterations || 100_000);
  return computed.hash === row.password_hash;
}

function randomBytes(len) {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return arr;
}

export function newToken(bytes = 32) {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  let s = '';
  for (const b of raw) s += String.fromCharCode(b);
  return base64url(s);
}

export function cookieName() {
  return COOKIE_NAME;
}

export function refreshCookieName() {
  return REFRESH_COOKIE_NAME;
}

export function sessionCookie(token, maxAgeSeconds = SESSION_EXPIRY) {
  return `${COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`;
}

export function refreshCookie(token, maxAgeSeconds = REFRESH_EXPIRY) {
  return `${REFRESH_COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`;
}

export function clearedCookies() {
  return [
    `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`,
    `${REFRESH_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`,
  ];
}

export function setSessionCookie(headers, token, maxAgeSeconds = SESSION_EXPIRY) {
  headers.append('Set-Cookie', sessionCookie(token, maxAgeSeconds));
}

export function setRefreshCookie(headers, token, maxAgeSeconds = REFRESH_EXPIRY) {
  headers.append('Set-Cookie', refreshCookie(token, maxAgeSeconds));
}

export function clearSessionCookie(headers) {
  for (const cookie of clearedCookies()) headers.append('Set-Cookie', cookie);
}

export function readSessionCookie(request) {
  return readCookie(request, cookieName());
}

export function readRefreshCookie(request) {
  return readCookie(request, refreshCookieName());
}

function readCookie(request, name) {
  // Accepts a Request or a raw Cookie header string.
  const raw = typeof request === 'string' ? request : (request?.headers?.get('Cookie') || '');
  const prefix = `${name}=`;
  const found = raw.split(';').map((x) => x.trim()).find((x) => x.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
}

// Supabase queries using service role
export async function pgQuery(env, table, options = {}) {
  const { method = 'GET', body, params, single, schema = 'chitragupta' } = options;
  let url = `${env.SUPABASE_URL}/rest/v1/${table}`;
  if (params) url += '?' + new URLSearchParams(params).toString();
  const headers = {
    'Content-Type': 'application/json',
    'apikey': env.SUPABASE_SERVICE_ROLE_KEY,
    'Authorization': `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    'Accept': 'application/json',
    'Accept-Profile': schema,
    'Content-Profile': schema,
  };
  if (single && method === 'GET') headers['Accept'] = 'application/vnd.pgrst.object+json';
  if (single && (method === 'POST' || method === 'PATCH')) {
    headers['Accept'] = 'application/vnd.pgrst.object+json';
    headers['Prefer'] = 'return=representation';
  }
  const resp = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await resp.text();
  try { return { data: text ? JSON.parse(text) : null, status: resp.status, ok: resp.ok }; }
  catch { return { data: text, status: resp.status, ok: resp.ok }; }
}

export async function getUserByAuthId(env, authUserId) {
  return pgQuery(env, 'users', {
    params: { 'auth_user_id': `eq.${authUserId}`, 'limit': '1' },
    single: true
  });
}

export async function getUserByEmail(env, email) {
  return pgQuery(env, 'users', {
    params: { 'email': `eq.${email}`, 'limit': '1' },
    single: true
  });
}

export async function getUserById(env, id) {
  return pgQuery(env, 'users', {
    params: { 'id': `eq.${id}`, 'limit': '1' },
    single: true
  });
}

export async function getUserMemberships(env, userId) {
  return pgQuery(env, 'workspace_members', {
    params: { 'user_id': `eq.${userId}` }
  });
}

export async function createUser(env, { email, name, password, dateOfBirth }) {
  const existing = await getUserByEmail(env, email);
  if (existing.ok && existing.data) return null;
  
  const pw = await hashPassword(password);
  const created = nowIso();
  
  // Let database generate UUID via gen_random_uuid()
  const userResult = await pgQuery(env, 'users', {
    method: 'POST',
    body: { email, name, auth_user_id: null, date_of_birth: dateOfBirth || null, created_at: created, updated_at: created },
    single: true
  });
  if (!userResult.ok) {
    console.error('[createUser] Failed to create user:', userResult);
    throw new Error(`Failed to create user: ${userResult.data?.message || userResult.status}`);
  }
  
  const userId = userResult.data.id;
  const authUserId = userId; // Use the same ID for auth_user_id
  
  // Update auth_user_id to match the generated UUID
  await pgQuery(env, 'users', {
    method: 'PATCH',
    body: { auth_user_id: authUserId },
    params: { 'id': `eq.${userId}` }
  });
  
  const credResult = await pgQuery(env, 'user_credentials', {
    method: 'POST',
    body: { user_id: userId, password_hash: pw.hash, salt: pw.salt, iterations: pw.iterations, created_at: created }
  });
  if (!credResult.ok) {
    console.error('[createUser] Failed to create user_credentials:', credResult);
    throw new Error(`Failed to create credentials: ${credResult.data?.message || credResult.status}`);
  }
  
  return { id: userId, email, name };
}

export async function createSession(env, userId) {
  const token = newToken();
  const refreshToken = newToken();
  const created = nowIso();
  const expires = new Date(Date.now() + SESSION_EXPIRY * 1000).toISOString();
  const refreshExpires = new Date(Date.now() + REFRESH_EXPIRY * 1000).toISOString();

  // No `id`: sessions.id is a uuid with a gen_random_uuid() default. Posting a
  // base64 string there failed with 22P02 and left the table empty (KAN-123).
  const res = await pgQuery(env, 'sessions', {
    method: 'POST',
    body: {
      user_id: userId,
      token_hash: await hash(token),
      refresh_token_hash: await hash(refreshToken),
      created_at: created,
      expires_at: expires,
      refresh_expires_at: refreshExpires,
    },
  });
  if (!res.ok) throw new Error(`Failed to create session: ${res.status}`);

  // Opportunistic GC: a small deployment may never run the scheduled job, and
  // expired sessions must not pile up (KAN-124).
  await gcExpiredSessions(env);

  return { token, refreshToken };
}

export async function getSession(env, token) {
  if (!token) return null;
  const row = await pgQuery(env, 'sessions', {
    params: { 'token_hash': `eq.${await hash(token)}`, 'expires_at': `gt.${nowIso()}`, 'limit': '1' },
    single: true
  });
  if (!row.ok || !row.data) return null;
  return { userId: row.data.user_id };
}

export async function deleteSession(env, token) {
  if (!token) return;
  await pgQuery(env, 'sessions', {
    method: 'DELETE',
    params: { 'token_hash': `eq.${await hash(token)}` }
  });
}

export async function deleteSessionByRefreshToken(env, refreshToken) {
  if (!refreshToken) return;
  await pgQuery(env, 'sessions', {
    method: 'DELETE',
    params: { 'refresh_token_hash': `eq.${await hash(refreshToken)}` }
  });
}

// Rotates a refresh token: the old session row is deleted and a new one is
// minted, so a refresh token is good for exactly one use (KAN-124).
export async function rotateSession(env, refreshToken) {
  if (!refreshToken) return null;
  const tokenHash = await hash(refreshToken);
  const row = await pgQuery(env, 'sessions', {
    params: {
      'refresh_token_hash': `eq.${tokenHash}`,
      'refresh_expires_at': `gt.${nowIso()}`,
      'limit': '1',
    },
    single: true
  });
  if (!row.ok || !row.data) return null;

  // Delete first: a replayed refresh token finds no row and is refused.
  await deleteSessionByRefreshToken(env, refreshToken);
  const session = await createSession(env, row.data.user_id);
  return { ...session, userId: row.data.user_id };
}

// Session GC (KAN-124): expired access sessions and expired refresh windows
// are removed. Called when a session is created and from the scheduled jobs.
export async function gcExpiredSessions(env) {
  const now = nowIso();
  try {
    await pgQuery(env, 'sessions', {
      method: 'DELETE',
      params: {
        or: `(expires_at.lt.${now},refresh_expires_at.lt.${now})`,
      },
    });
  } catch (e) {
    console.error('[gcExpiredSessions]', e?.message || e);
  }
}

export async function issueMagicLink(env, email, purpose = 'verify', ttlMs = 10 * 60 * 1000) {
  const token = newToken();
  const created = nowIso();
  const expires = new Date(Date.now() + ttlMs).toISOString();

  // magic_links.id is a uuid as well — same 22P02 failure as sessions (KAN-123).
  const res = await pgQuery(env, 'magic_links', {
    method: 'POST',
    body: { email, purpose, token_hash: await hash(token), created_at: created, expires_at: expires },
  });
  if (!res.ok) throw new Error(`Failed to issue magic link: ${res.status}`);

  return token;
}

export async function verifyMagicLink(env, token, purpose = 'verify') {
  const tokenHash = await hash(token);
  const row = await pgQuery(env, 'magic_links', {
    params: { 'token_hash': `eq.${tokenHash}`, 'purpose': `eq.${purpose}`, 'used_at': 'is.null', 'expires_at': `gt.${nowIso()}`, 'limit': '1' },
    single: true
  });
  if (!row.ok || !row.data) return null;
  
  const claimed = await pgQuery(env, 'magic_links', {
    method: 'PATCH',
    body: { used_at: nowIso() },
    params: { 'id': `eq.${row.data.id}` },
    single: true
  });
  // `single` makes PostgREST answer 406 when the update matched no row, so a
  // lost race (two requests claiming the same link) fails closed.
  if (!claimed.ok) return null;
  
  return row.data.email;
}

export async function verifyAuth(request, env) {
  // Authorization header first, then the session cookie.
  const auth = request.headers.get('Authorization');
  const token = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : readSessionCookie(request);
  if (!token) return null;

  const session = await getSession(env, token);
  if (!session) return null;

  const user = await getUserById(env, session.userId);
  if (!user.ok || !user.data) return null;

  return { id: user.data.id, sub: user.data.id, email: user.data.email, name: user.data.name };
}

// ---------------------------------------------------------------------------
// Email delivery (KAN-124)
//
// The magic-link tokens were issued but never sent: a sign-up or a password
// reset produced a token nobody received. Resend is configured in production
// (RESEND_API_KEY); without it the mail is skipped and logged, not sent.
// ---------------------------------------------------------------------------

// The greeting is the only untrusted value in the HTML body, so strip the
// characters that could open a tag or an entity.
function plainText(value) {
  return String(value ?? '').replace(/[<>&"']/g, '').trim();
}

export function appUrl(env) {
  return env.APP_URL || 'https://chitragupta.vayalabs.in';
}

export async function sendVerificationEmail(env, user) {
  const token = await issueMagicLink(env, user.email, 'verify');
  const link = `${appUrl(env)}/auth/verify-email?token=${encodeURIComponent(token)}`;
  const greeting = plainText(user.name) ? `Hi ${plainText(user.name)},` : 'Hi,';
  return sendEmail(env, {
    to: user.email,
    subject: 'Verify your Chitragupta email address',
    html: `<p>${greeting}</p>
<p>Welcome to Chitragupta. Confirm this email address to finish setting up your account:</p>
<p><a href="${link}">Verify my email</a></p>
<p>The link expires in 10 minutes. If you did not create an account, ignore this email.</p>`,
    text: `Welcome to Chitragupta. Verify your email address: ${link} (expires in 10 minutes).`,
  });
}

export async function sendPasswordResetEmail(env, email, name) {
  const token = await issueMagicLink(env, email, 'reset');
  const link = `${appUrl(env)}/auth/reset-password?token=${encodeURIComponent(token)}`;
  const greeting = plainText(name) ? `Hi ${plainText(name)},` : 'Hi,';
  return sendEmail(env, {
    to: email,
    subject: 'Reset your Chitragupta password',
    html: `<p>${greeting}</p>
<p>Use the link below to choose a new password:</p>
<p><a href="${link}">Reset my password</a></p>
<p>The link expires in 10 minutes. If you did not ask for this, ignore this email.</p>`,
    text: `Reset your Chitragupta password: ${link} (expires in 10 minutes).`,
  });
}

// Redeems a verification token: marks the address verified so the
// ADMIN_EMAILS allow-list (which counts only verified addresses) can match.
export async function redeemVerificationToken(env, token) {
  if (!token) return false;
  const email = await verifyMagicLink(env, token, 'verify');
  if (!email) return false;

  const user = await getUserByEmail(env, email);
  if (!user.ok || !user.data) return false;

  const res = await pgQuery(env, 'users', {
    method: 'PATCH',
    body: { email_verified: true, email_verified_at: nowIso(), updated_at: nowIso() },
    params: { 'id': `eq.${user.data.id}` },
  });
  return res.ok;
}

// Completes a password reset: the token is single-use (verifyMagicLink claims
// it), the new hash replaces the old one.
export async function resetPasswordWithToken(env, token, newPassword) {
  const email = await verifyMagicLink(env, token, 'reset');
  const user = email ? await getUserByEmail(env, email) : null;
  if (!user || !user.ok || !user.data) {
    return { ok: false, status: 400, message: 'Invalid or expired reset token' };
  }

  const pw = await hashPassword(newPassword);
  const res = await pgQuery(env, 'user_credentials', {
    method: 'PATCH',
    body: { password_hash: pw.hash, salt: pw.salt, iterations: pw.iterations, updated_at: nowIso() },
    params: { 'user_id': `eq.${user.data.id}` },
  });
  if (!res.ok) return { ok: false, status: 500, message: 'Failed to update the password' };

  return { ok: true, status: 200, message: 'Password updated.' };
}
