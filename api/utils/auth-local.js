// Local auth module for chitragupta — replaces Better-Auth service (decommissioned 2026-12-01).
// Uses Supabase (PostgREST) for user storage, JWT for sessions.
// Cloudflare Workers compatible — uses Web Crypto API only.

const APP = 'chitragupta';
const JWT_SECRET = 'change-me-in-production'; // Should come from env in production
const JWT_EXPIRY = 7 * 86400; // 7 days
const COOKIE_NAME = 'chitragupta_token';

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

function base64urlDecode(input) {
  const padded = input + '='.repeat((4 - (input.length % 4)) % 4);
  const s = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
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

export async function createLocalToken(payload) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const fullPayload = { ...payload, exp: now + JWT_EXPIRY, iat: now };
  
  const encodedHeader = base64url(JSON.stringify(header));
  const encodedPayload = base64url(JSON.stringify(fullPayload));
  const data = `${encodedHeader}.${encodedPayload}`;
  
  const signature = await crypto.subtle.sign(
    'HMAC',
    await crypto.subtle.importKey('raw', enc.encode(JWT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
    enc.encode(data)
  );
  const encodedSignature = base64url(signature);
  
  return `${data}.${encodedSignature}`;
}

export async function verifyLocalToken(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    
    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    const data = `${encodedHeader}.${encodedPayload}`;
    
    const expectedSignature = await crypto.subtle.sign(
      'HMAC',
      await crypto.subtle.importKey('raw', enc.encode(JWT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
      enc.encode(data)
    );
    const expectedEncoded = base64url(expectedSignature);
    
    if (encodedSignature.length !== expectedEncoded.length) return null;
    let diff = 0;
    for (let i = 0; i < encodedSignature.length; i++) {
      diff |= encodedSignature.charCodeAt(i) ^ expectedEncoded.charCodeAt(i);
    }
    if (diff !== 0) return null;
    
    const payload = JSON.parse(new TextDecoder().decode(base64urlDecode(encodedPayload)));
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    
    return payload;
  } catch {
    return null;
  }
}

export function cookieName() {
  return COOKIE_NAME;
}

export function setSessionCookie(headers, token, maxAgeSeconds = JWT_EXPIRY) {
  headers.append('Set-Cookie', `${cookieName()}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`);
}

export function clearSessionCookie(headers) {
  headers.append('Set-Cookie', `${cookieName()}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
}

export function readSessionCookie(request) {
  const raw = request.headers.get('Cookie') || '';
  const name = `${cookieName()}=`;
  const found = raw.split(';').map((x) => x.trim()).find((x) => x.startsWith(name));
  return found ? found.slice(name.length) : null;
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
  const created = nowIso();
  const expires = new Date(Date.now() + JWT_EXPIRY * 1000).toISOString();
  
  await pgQuery(env, 'sessions', {
    method: 'POST',
    body: { id: newToken(16), user_id: userId, token_hash: await hash(token), created_at: created, expires_at: expires },
    single: true
  });
  
  return token;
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

export async function issueMagicLink(env, email, purpose = 'verify', ttlMs = 10 * 60 * 1000) {
  const token = newToken();
  const created = nowIso();
  const expires = new Date(Date.now() + ttlMs).toISOString();
  
  await pgQuery(env, 'magic_links', {
    method: 'POST',
    body: { id: newToken(16), email, purpose, token_hash: await hash(token), created_at: created, expires_at: expires },
    single: true
  });
  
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
    params: { 'id': `eq.${row.data.id}` }
  });
  if (!claimed.ok || claimed.data === 0) return null;
  
  return row.data.email;
}

export async function verifyAuth(request, env) {
  // Try Authorization header first
  const auth = request.headers.get('Authorization');
  if (auth?.startsWith('Bearer ')) {
    const token = auth.slice(7);
    const payload = await verifyLocalToken(token);
    if (payload) {
      const user = await getUserById(env, payload.sub);
      if (user.ok && user.data) {
        return { id: user.data.id, sub: user.data.id, email: user.data.email, name: user.data.name };
      }
    }
  }
  
  // Fallback to cookie
  const cookieToken = readSessionCookie(request);
  if (cookieToken) {
    const payload = await verifyLocalToken(cookieToken);
    if (payload) {
      const user = await getUserById(env, payload.sub);
      if (user.ok && user.data) {
        return { id: user.data.id, sub: user.data.id, email: user.data.email, name: user.data.name };
      }
    }
  }
  
  return null;
}

export async function handleAuth(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace('/api/auth', '');
  const method = request.method;
  const origin = env.APP_URL || 'https://chitragupta.vayalabs.in';
  
  const corsHeaders = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin',
  };
  
  function j(body, status = 200, extra = {}) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json', ...extra }
    });
  }
  
  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: { ...corsHeaders, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '86400' }
    });
  }
  
  try {
    // Sign up
    if (path === '/sign-up' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      if (body.website) return j({ user: null, session: null }); // honeypot
      if (!body.email || !body.password || !body.fullName) {
        return j({ message: 'email, password and fullName are required', code: 'VALIDATION_ERROR' }, 400);
      }
      
      // Date of birth check (18+)
      if (body.dateOfBirth) {
        const d = new Date(`${body.dateOfBirth}T00:00:00`);
        if (Number.isNaN(d.getTime())) {
          return j({ message: 'Invalid date of birth', code: 'VALIDATION_ERROR' }, 400);
        }
        const cutoff = new Date();
        cutoff.setFullYear(cutoff.getFullYear() - 18);
        if (d > cutoff) {
          return j({ message: 'You must be 18 or older to create an account.', code: 'VALIDATION_ERROR' }, 400);
        }
      }
      
      const db = env; // Use env directly for pgQuery
      
      // Check if user exists
      const existing = await getUserByEmail(env, body.email);
      if (existing.ok && existing.data) {
        const { data: memberData } = await pgQuery(env, 'workspace_members', { params: { 'user_id': `eq.${existing.data.id}`, 'limit': '1' } });
        if (memberData && memberData.length > 0) {
          return j({ message: 'Email already registered. Please login.', code: 'DUPLICATE_ENTRY' }, 409);
        }
      }
      
      const result = await createUser(env, { email: body.email, name: body.fullName, password: body.password, dateOfBirth: body.dateOfBirth });
      if (!result) return j({ message: 'Email already registered. Please login.', code: 'CONFLICT' }, 409);
      
      // Handle invite code or business creation
      let organizationId;
      let role = 'MEMBER';
      let organizations = [];
      
      if (body.inviteCode) {
        const { data: invite } = await pgQuery(env, 'workspace_invites', { params: { 'code': `eq.${body.inviteCode}`, 'limit': '1' }, single: true });
        if (!invite) return j({ message: 'Invalid invite code', code: 'INVALID_INPUT' }, 400);
        if (invite.expires_at && new Date(invite.expires_at) < new Date()) {
          return j({ message: 'Invite code expired', code: 'INVALID_INPUT' }, 400);
        }
        
        organizationId = invite.workspace_id;
        await pgQuery(env, 'workspace_members', {
          method: 'POST',
          body: { workspace_id: organizationId, user_id: result.id, member_name: body.fullName, role: invite.role || 'MEMBER', ownership_percentage: invite.role === 'OWNER' ? 100 : 0 }
        });
        await pgQuery(env, 'workspace_invites', { method: 'DELETE', params: { 'id': `eq.${invite.id}` } });
        
        const { data: allOrgs } = await pgQuery(env, 'workspace_members', { params: { 'user_id': `eq.${result.id}` } });
        organizations = allOrgs.map(o => ({ id: o.workspace_id, role: o.role }));
        role = invite.role || 'MEMBER';
      } else if (body.businessName) {
        const { data: businessData, error: businessError } = await pgQuery(env, 'workspaces', {
          method: 'POST',
          body: { name: body.businessName, owner_id: result.id, status: 'active', subscription_tier: 'FREE' },
          single: true
        });
        if (businessError) throw businessError;
        
        organizationId = businessData.id;
        await pgQuery(env, 'workspace_members', {
          method: 'POST',
          body: { workspace_id: businessData.id, user_id: result.id, member_name: body.fullName, role: 'OWNER', ownership_percentage: 100 }
        });
        
        organizations = [{ id: businessData.id, role: 'OWNER' }];
        role = 'OWNER';
      } else {
        return j({ message: 'Business name or invite code required', code: 'INVALID_INPUT' }, 400);
      }
      
      const token = await createSession(env, result.id);
      const headers = new Headers();
      setSessionCookie(headers, token);
      
      return j({ userId: result.id, organizationId, organizations, role, token, refreshToken: token }, 201, { 'Set-Cookie': headers.get('Set-Cookie') });
    }
    
    // Sign in
    if (path === '/sign-in' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      if (!body.email || !body.password) {
        return j({ message: 'Email and password required', code: 'VALIDATION_ERROR' }, 400);
      }
      
      const user = await getUserByEmail(env, body.email);
      if (!user.ok || !user.data) {
        return j({ message: 'Invalid email or password', code: 'INVALID_CREDENTIALS' }, 401);
      }
      
      const cred = await pgQuery(env, 'user_credentials', { params: { 'user_id': `eq.${user.data.id}`, 'limit': '1' }, single: true });
      if (!cred.ok || !cred.data || !(await verifyPassword(cred.data, body.password))) {
        return j({ message: 'Invalid email or password', code: 'INVALID_CREDENTIALS' }, 401);
      }
      
      const { data: memberData } = await pgQuery(env, 'workspace_members', { params: { 'user_id': `eq.${user.data.id}` } });
      if (!memberData || memberData.length === 0) {
        return j({ message: 'User has no organization access', code: 'UNAUTHORIZED' }, 401);
      }
      
      const organizations = memberData.map(m => ({ id: m.workspace_id, role: m.role }));
      const defaultOrg = organizations[0];
      
      const token = await createSession(env, user.data.id);
      const headers = new Headers();
      setSessionCookie(headers, token);
      
      // Audit login
      await pgQuery(env, 'audit_logs', {
        method: 'POST',
        body: { workspace_id: defaultOrg.id, user_id: user.data.id, action: 'login', entity_type: 'user', entity_id: user.data.id, ip_address: request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For'), user_agent: request.headers.get('User-Agent') }
      }).catch(() => {});
      
      return j({
        userId: user.data.id,
        authUserId: user.data.id,
        organizationId: defaultOrg.id,
        organizations,
        role: defaultOrg.role,
        token,
        refreshToken: token,
        user: { id: user.data.id, email: user.data.email, name: user.data.name, app: APP }
      }, 200, { 'Set-Cookie': headers.get('Set-Cookie') });
    }
    
    // Refresh
    if (path === '/refresh' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const { refreshToken } = body;
      if (!refreshToken) return j({ message: 'Refresh token required', code: 'INVALID_INPUT' }, 400);
      
      const payload = await verifyLocalToken(refreshToken);
      if (!payload) return j({ message: 'Invalid or expired session', code: 'UNAUTHORIZED' }, 401);
      
      const user = await getUserById(env, payload.sub);
      if (!user.ok || !user.data) return j({ message: 'User not found', code: 'UNAUTHORIZED' }, 401);
      
      const { data: memberData } = await pgQuery(env, 'workspace_members', { params: { 'user_id': `eq.${user.data.id}` } });
      if (!memberData || memberData.length === 0) return j({ message: 'No organization access', code: 'UNAUTHORIZED' }, 401);
      
      const newToken = await createSession(env, user.data.id);
      
      return j({
        token: newToken,
        refreshToken: newToken,
        userId: user.data.id,
        organizationId: memberData[0].workspace_id,
      });
    }
    
    // Session
    if (path === '/verify' && method === 'GET') {
      const cookieToken = readSessionCookie(request);
      const session = await getSession(env, cookieToken);
      if (!session) return j({ valid: false, user: null, app: APP });
      
      const user = await getUserById(env, session.userId);
      return j({ valid: true, user: user.data, app: APP });
    }
    
    // Sign out
    if (path === '/sign-out' && method === 'POST') {
      await deleteSession(env, readSessionCookie(request));
      const headers = new Headers();
      clearSessionCookie(headers);
      return j({ success: true }, 200, { 'Set-Cookie': headers.get('Set-Cookie') });
    }
    
    // Forgot password
    if (path === '/forget-password' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      if (body.website) return j({ success: true, message: 'Recovery email sent if account exists' }); // honeypot
      const user = await getUserByEmail(env, body.email || '');
      if (user.ok && user.data) {
        const token = await issueMagicLink(env, user.data.email, 'reset');
        // TODO: Send reset email
      }
      return j({ success: true, message: 'Recovery email sent if account exists' });
    }
    
    // Reset password
    if (path === '/reset-password' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      if (!body.token || !body.newPassword) return j({ message: 'token and newPassword required', code: 'INVALID_INPUT' }, 400);
      
      const email = await verifyMagicLink(env, body.token, 'reset');
      const user = email ? await getUserByEmail(env, email) : null;
      if (!user || !user.ok || !user.data) return j({ message: 'Invalid or expired reset token', code: 'INVALID_TOKEN' }, 400);
      
      const pw = await hashPassword(body.newPassword);
      await pgQuery(env, 'user_credentials', {
        method: 'PATCH',
        body: { password_hash: pw.hash, salt: pw.salt, iterations: pw.iterations, updated_at: nowIso() },
        params: { 'user_id': `eq.${user.data.id}` }
      });
      
      return j({ success: true, message: 'Password updated.' });
    }
    
    // Magic link request
    if (path === '/magic-link/request' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const user = await getUserByEmail(env, body.email || '');
      if (user.ok && user.data) {
        const token = await issueMagicLink(env, user.data.email, 'login');
        // TODO: Send magic link email
      }
      return j({ status: true });
    }
    
    // Magic link verify
    if (path === '/magic-link/verify' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const token = body?.token;
      const email = token ? await verifyMagicLink(env, token, 'login') : null;
      const user = email ? await getUserByEmail(env, email) : null;
      if (!user.ok || !user.data) return j({ status: false, message: 'Invalid or expired token' }, 400);
      
      const sessionToken = await createSession(env, user.data.id);
      const h = new Headers();
      setSessionCookie(h, sessionToken);
      return j({ status: true, user: user.data }, 200, { 'Set-Cookie': h.get('Set-Cookie') });
    }
    
    // GET must never consume a single-use token
    if (path === '/magic-link/verify' && method === 'GET') {
      return j({ error: 'USE_POST', message: 'Magic link verification requires POST. GET is refused so link prefetch cannot consume the token.' }, 405);
    }
    
    // Verify email
    if (path === '/verify-email' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const email = body?.token ? await verifyMagicLink(env, body.token, 'verify') : null;
      if (!email) return j({ status: false, message: 'Invalid or expired token' }, 400);
      
      const user = await getUserByEmail(env, email);
      if (user.ok && user.data) {
        await pgQuery(env, 'users', {
          method: 'PATCH',
          body: { email_verified: true, email_verified_at: nowIso(), updated_at: nowIso() },
          params: { 'id': `eq.${user.data.id}` }
        });
      }
      
      return j({ status: true });
    }
    
    if (path === '/verify-email' && method === 'GET') {
      return j({ error: 'USE_POST', message: 'Email verification requires POST. GET is refused so link prefetch cannot consume the token.' }, 405);
    }
    
    // Send verification
    if (path === '/send-verification' && method === 'POST') {
      const session = await getSession(env, readSessionCookie(request));
      const user = session ? await getUserById(env, session.userId) : null;
      if (!user.ok || !user.data) return j({ error: 'UNAUTHORIZED' }, 401);
      
      const vt = await issueMagicLink(env, user.data.email, 'verify');
      // TODO: Send verification email
      
      return j({ status: true });
    }
    
    return j({ error: 'NOT_FOUND', path }, 404);
  } catch (err) {
    console.error('[auth-local]', err);
    return j({ error: 'INTERNAL_ERROR', message: err.message }, 500);
  }
}