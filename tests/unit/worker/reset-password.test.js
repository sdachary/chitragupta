// ponytail: the reset page posted to /auth/v2/reset-password, a GoTrue
// leftover nothing serves — so a Chitragupta user who GOT the mail still
// couldn't set a password. The worker now forwards to Better Auth like the
// recover path does. These drive the real handler with stubbed fetch.
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { resetConfirmHandler } from '../../../public/modules/auth/handlers/auth.js';

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });
let requests;

beforeEach(() => {
  requests = [];
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    requests.push({ url: String(input), body: init.body ? JSON.parse(init.body) : undefined });
    return json({ ok: true });
  });
});

const fakeCtx = (body) => ({
  env: {},
  get: () => undefined,
  req: { json: async () => body },
  json: (obj, status = 200) => ({ status, body: obj }),
});

describe('reset-password confirm', () => {
  it('rejects a missing password or token without calling Better Auth', async () => {
    for (const body of [{}, { newPassword: 'x' }, { token: 't' }]) {
      const res = await resetConfirmHandler(fakeCtx(body));
      expect(res.status).toBe(400);
    }
    expect(requests.length).toBe(0);
  });

  it('forwards token + password to Better Auth and reports success', async () => {
    const res = await resetConfirmHandler(fakeCtx({ newPassword: 'Newpass123!', token: 'tok' }));
    expect(res.status).toBe(200);
    expect(requests[0].url).toContain('/reset-password');
    expect(requests[0].body).toEqual({ newPassword: 'Newpass123!', token: 'tok' });
  });

  it('turns a rejected token into a readable 400, not a 500', async () => {
    globalThis.fetch = jest.fn(async () => ({ ok: false, status: 400, json: async () => ({ message: 'Invalid token' }) }));
    const res = await resetConfirmHandler(fakeCtx({ newPassword: 'Newpass123!', token: 'bad' }));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/Invalid token/);
  });
});
