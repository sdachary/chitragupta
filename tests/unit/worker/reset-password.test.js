// The reset page posts to /api/auth/reset-password. Better-Auth is gone, so
// the handler now delegates to the local `handleAuth` reset branch; these
// tests drive it with stubbed PostgREST calls.
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { resetConfirmHandler } from '../../../api/auth/handlers/auth.js';

const json = (v, status = 200) => new Response(JSON.stringify(v), {
  status, headers: { 'Content-Type': 'application/json' },
});
const fakeEnv = {
  SUPABASE_URL: 'https://api.vayalabs.in',
  SUPABASE_SERVICE_ROLE_KEY: 'test-key',
  APP_URL: 'https://chitragupta.vayalabs.in',
};
const fakeCtx = (body) => ({
  env: fakeEnv,
  get: () => undefined,
  req: { json: async () => body },
  json: (obj, status = 200) => ({ status, body: obj }),
});

let requests;
const stubFetch = (reply) => {
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    requests.push({ url: String(input), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined });
    return reply(String(input), init.method || 'GET');
  });
};

beforeEach(() => { requests = []; });

const happyPath = (url, method) => {
  if (url.includes('magic_links')) return method === 'GET' ? json({ id: 'ml1', email: 'user@example.com' }) : json([{ id: 'ml1' }]);
  if (url.includes('users')) return json({ id: 'u1', email: 'user@example.com' });
  if (url.includes('user_credentials')) return json([{ id: 'c1' }]);
  return json({ ok: true });
};

describe('reset-password confirm', () => {
  it('rejects a missing password or token without touching the database', async () => {
    stubFetch(happyPath);
    for (const body of [{}, { newPassword: 'x' }, { token: 't' }]) {
      const res = await resetConfirmHandler(fakeCtx(body));
      expect(res.status).toBe(400);
    }
    expect(requests.length).toBe(0);
  });

  it('resets the local password hash and reports success', async () => {
    stubFetch(happyPath);
    const res = await resetConfirmHandler(fakeCtx({ newPassword: 'Newpass123!', token: 'tok' }));
    expect(res.status).toBe(200);
    const patch = requests.find(r => r.url.includes('user_credentials') && r.method === 'PATCH');
    expect(patch?.body).toEqual(expect.objectContaining({
      password_hash: expect.any(String), salt: expect.any(String), iterations: expect.any(Number),
    }));
  });

  it('turns a rejected token into a readable 400, not a 500', async () => {
    stubFetch((url, method) => url.includes('magic_links') && method === 'GET' ? json(null, 400) : happyPath(url, method));
    const res = await resetConfirmHandler(fakeCtx({ newPassword: 'Newpass123!', token: 'bad' }));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/Invalid or expired reset token/);
  });
});
