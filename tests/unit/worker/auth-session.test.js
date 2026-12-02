// Local auth sessions (KAN-123). A session is an opaque token stored hashed in
// chitragupta.sessions — these tests drive the real helpers against a stubbed
// PostgREST, including the failure mode that broke production (a non-uuid id
// posted into a uuid column).
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { createSession, getSession, deleteSession, hash } from '../../../api/utils/auth-local.js';
import { authMiddleware } from '../../../api/middleware/auth.js';

const env = { SUPABASE_URL: 'https://api.vayalabs.in', SUPABASE_SERVICE_ROLE_KEY: 'test-key', SUPABASE_SCHEMA: 'chitragupta' };

let requests;
let rows;

const fakePostgrest = (url, method) => {
  const parsed = new URL(url);
  if (!parsed.pathname.endsWith('/sessions')) return new Response('{}', { status: 404 });

  if (method === 'POST') {
    rows.push({ id: `row-${rows.length + 1}`, ...requests[requests.length - 1].body });
    return new Response('', { status: 201 });
  }

  const tokenHash = parsed.searchParams.get('token_hash');
  const expiresFilter = parsed.searchParams.get('expires_at');
  const expires = expiresFilter?.startsWith('gt.') ? expiresFilter.slice(3) : null;
  const matches = (r) => `eq.${r.token_hash}` === tokenHash && (!expires || new Date(r.expires_at) > new Date(expires));

  if (method === 'GET') {
    const row = rows.find(matches);
    if (!row) return new Response('', { status: 406 }); // PostgREST: no object for Accept: ...object+json
    return Response.json(row);
  }

  if (method === 'DELETE') {
    const idx = rows.findIndex(matches);
    if (idx >= 0) rows.splice(idx, 1);
    return new Response(null, { status: 204 });
  }

  return new Response('{}', { status: 405 });
};

// The middleware reads the user and the memberships through supabase-js, which
// speaks the same PostgREST protocol over the same global fetch.
const fakeUsers = (url) => {
  const parsed = new URL(url);
  if (parsed.pathname.endsWith('/users')) {
    return Response.json({ id: 'user-1', name: 'Test', email: 't@example.com', role: 'member', email_verified: false });
  }
  if (parsed.pathname.endsWith('/workspace_members')) {
    return Response.json([{ workspace_id: 'ws-1', role: 'OWNER' }]);
  }
  return new Response('{}', { status: 404 });
};

beforeEach(() => {
  requests = [];
  rows = [];
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const method = init.method || 'GET';
    requests.push({ url: String(input), method, body: init.body ? JSON.parse(init.body) : undefined });
    const url = String(input);
    if (url.includes('/sessions')) return fakePostgrest(url, method);
    return fakeUsers(url);
  });
});

describe('local auth sessions', () => {
  it('stores the session without overriding the uuid id and resolves it by hash', async () => {
    const token = await createSession(env, 'user-1');

    const insert = requests[0];
    expect(insert.method).toBe('POST');
    expect(insert.body.id).toBeUndefined();
    expect(insert.body.user_id).toBe('user-1');
    expect(insert.body.token_hash).toBe(await hash(token));
    expect(insert.body.token_hash).not.toBe(token); // never store the token itself

    expect(await getSession(env, token)).toEqual({ userId: 'user-1' });
  });

  it('fails loudly when the session row cannot be stored', async () => {
    globalThis.fetch = jest.fn(async () => new Response('{}', { status: 400 }));
    await expect(createSession(env, 'user-1')).rejects.toThrow(/Failed to create session/);
  });

  it('revokes a session on delete', async () => {
    const token = await createSession(env, 'user-1');
    await deleteSession(env, token);
    expect(await getSession(env, token)).toBeNull();
  });

  it('rejects an unknown token', async () => {
    expect(await getSession(env, 'not-a-session')).toBeNull();
  });

  it('rejects an expired session', async () => {
    globalThis.fetch = jest.fn(async (input, init = {}) => {
      const method = init.method || 'GET';
      requests.push({ url: String(input), method, body: init.body ? JSON.parse(init.body) : undefined });
      if (method === 'POST') {
        rows.push({ id: 'row-1', ...requests[requests.length - 1].body });
        return new Response('', { status: 201 });
      }
      return new Response('', { status: 406 });
    });
    const token = await createSession(env, 'user-1');
    rows[0].expires_at = new Date(Date.now() - 1000).toISOString();
    expect(await getSession(env, token)).toBeNull();
  });

  it('lets the middleware through with a valid session token', async () => {
    const token = await createSession(env, 'user-1');
    const state = {};
    const c = {
      env,
      req: { header: (name) => (name === 'Authorization' ? `Bearer ${token}` : null) },
      set: (k, v) => { state[k] = v; },
      get: (k) => state[k],
      json: (obj, status = 200) => ({ status, body: obj }),
    };
    const next = jest.fn(async () => 'NEXT');

    expect(await authMiddleware(c, next)).toBe('NEXT');
    expect(state.user.userId).toBe('user-1');
    expect(state.user.organizations).toEqual([{ id: 'ws-1', role: 'OWNER' }]);
  });

  it('rejects an unknown session token in the middleware', async () => {
    const c = {
      env,
      req: { header: (name) => (name === 'Authorization' ? 'Bearer nope' : null) },
      set: () => {},
      get: () => undefined,
      json: (obj, status = 200) => ({ status, body: obj }),
    };
    const res = await authMiddleware(c, jest.fn());
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/Invalid or expired token/);
  });
});
