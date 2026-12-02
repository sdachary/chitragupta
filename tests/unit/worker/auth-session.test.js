// Local auth sessions (KAN-123, KAN-124). A session is an opaque token stored
// hashed in chitragupta.sessions — these tests drive the real helpers against a
// stubbed PostgREST, including the failure mode that broke production (a
// non-uuid id posted into a uuid column).
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import {
  createSession,
  getSession,
  deleteSession,
  deleteSessionByRefreshToken,
  rotateSession,
  gcExpiredSessions,
  hash,
} from '../../../api/utils/auth-local.js';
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
  const refreshHash = parsed.searchParams.get('refresh_token_hash');
  const expiresFilter = parsed.searchParams.get('expires_at');
  const refreshExpiresFilter = parsed.searchParams.get('refresh_expires_at');
  const expires = expiresFilter?.startsWith('gt.') ? expiresFilter.slice(3) : null;
  const refreshExpires = refreshExpiresFilter?.startsWith('gt.') ? refreshExpiresFilter.slice(3) : null;
  const matches = (r) => {
    if (tokenHash && `eq.${r.token_hash}` !== tokenHash) return false;
    if (refreshHash && `eq.${r.refresh_token_hash}` !== refreshHash) return false;
    if (expires && !(new Date(r.expires_at) > new Date(expires))) return false;
    if (refreshExpires && !(new Date(r.refresh_expires_at) > new Date(refreshExpires))) return false;
    return Boolean(tokenHash || refreshHash);
  };

  if (method === 'GET') {
    const row = rows.find(matches);
    if (!row) return new Response('', { status: 406 }); // PostgREST: no object for Accept: ...object+json
    return Response.json(row);
  }

  if (method === 'DELETE') {
    if (parsed.searchParams.get('or')) {
      // The GC sweep: drop every row whose access or refresh window is over.
      const now = Date.now();
      for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i];
        if (new Date(r.expires_at).getTime() < now || new Date(r.refresh_expires_at).getTime() < now) rows.splice(i, 1);
      }
      return new Response(null, { status: 204 });
    }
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
    const session = await createSession(env, 'user-1');

    const insert = requests[0];
    expect(insert.method).toBe('POST');
    expect(insert.body.id).toBeUndefined();
    expect(insert.body.user_id).toBe('user-1');
    expect(insert.body.token_hash).toBe(await hash(session.token));
    expect(insert.body.token_hash).not.toBe(session.token); // never store the token itself
    expect(insert.body.refresh_token_hash).toBe(await hash(session.refreshToken));

    expect(await getSession(env, session.token)).toEqual({ userId: 'user-1' });
  });

  it('fails loudly when the session row cannot be stored', async () => {
    globalThis.fetch = jest.fn(async () => new Response('{}', { status: 400 }));
    await expect(createSession(env, 'user-1')).rejects.toThrow(/Failed to create session/);
  });

  it('revokes a session on delete', async () => {
    const session = await createSession(env, 'user-1');
    await deleteSession(env, session.token);
    expect(await getSession(env, session.token)).toBeNull();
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
    const session = await createSession(env, 'user-1');
    rows[0].expires_at = new Date(Date.now() - 1000).toISOString();
    expect(await getSession(env, session.token)).toBeNull();
  });

  it('lets the middleware through with a valid session token', async () => {
    const session = await createSession(env, 'user-1');
    const state = {};
    const c = {
      env,
      req: { header: (name) => (name === 'Authorization' ? `Bearer ${session.token}` : null) },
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

describe('refresh-token rotation (KAN-124)', () => {
  it('mints a new access and refresh pair and kills the old one', async () => {
    const first = await createSession(env, 'user-1');
    const second = await rotateSession(env, first.refreshToken);

    expect(second.token).not.toBe(first.token);
    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(second.userId).toBe('user-1');

    // The rotated-out access token is dead...
    expect(await getSession(env, first.token)).toBeNull();
    // ...and so is the old refresh token: it cannot be replayed.
    expect(await rotateSession(env, first.refreshToken)).toBeNull();
  });

  it('refuses an expired refresh window', async () => {
    const session = await createSession(env, 'user-1');
    rows[0].refresh_expires_at = new Date(Date.now() - 1000).toISOString();
    expect(await rotateSession(env, session.refreshToken)).toBeNull();
  });

  it('deletes a session by its refresh token', async () => {
    const session = await createSession(env, 'user-1');
    await deleteSessionByRefreshToken(env, session.refreshToken);
    expect(await rotateSession(env, session.refreshToken)).toBeNull();
  });
});

describe('session GC (KAN-124)', () => {
  it('collects sessions whose access or refresh window is over', async () => {
    const live = await createSession(env, 'user-1');
    const dead = await createSession(env, 'user-2');
    rows.find((r) => r.user_id === 'user-2').expires_at = new Date(Date.now() - 1000).toISOString();

    await gcExpiredSessions(env);

    expect(rows.some((r) => r.user_id === 'user-2')).toBe(false);
    expect(rows.some((r) => r.user_id === 'user-1')).toBe(true);
    expect(await getSession(env, live.token)).toEqual({ userId: 'user-1' });
    expect(await rotateSession(env, dead.refreshToken)).toBeNull();
  });

  it('never throws when the sweep fails', async () => {
    globalThis.fetch = jest.fn(async () => { throw new Error('network down'); });
    await expect(gcExpiredSessions(env)).resolves.toBeUndefined();
  });
});
