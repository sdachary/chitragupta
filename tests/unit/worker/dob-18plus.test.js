// ponytail: DPDP has no guardian-consent flow here, so signup is 18+. The DB
// CHECK is the real gate (proven with live underage/adult inserts on prod
// 2026-10-06); these pin the readable 400s in front of it and that an adult
// DOB actually lands on the new row. Underage paths return before any network,
// so those two tests need no fetch stub at all.
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { signupHandler } from '../../../public/modules/auth/handlers/auth.js';
import { registerUserHandler } from '../../../public/modules/users/handlers/users.js';

const env = { SUPABASE_URL: 'http://pgrst', SUPABASE_SERVICE_ROLE_KEY: 'sk-test', SUPABASE_SCHEMA: 'chitragupta' };
const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });
let requests;

beforeEach(() => {
  requests = [];
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    requests.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });
    // Better Auth signup through the worker path.
    if (url.includes('/sign-up/email')) return json({ user: { id: 'ba1' } });
    // App users table: nobody home, then accept the insert.
    if (url.includes('/users') && method === 'GET') return json(null);
    if (url.includes('/users') && method === 'POST') {
      const b = JSON.parse(init.body);
      return json({ id: 'u1', email: b.email, date_of_birth: b.date_of_birth || null });
    }
    return json([]);
  });
});

const KID = new Date(Date.now() - 10 * 365 * 24 * 3600 * 1000).toISOString().slice(0, 10);
const ADULT = new Date(Date.now() - 30 * 365 * 24 * 3600 * 1000).toISOString().slice(0, 10);

const fakeCtx = (body) => ({
  env,
  get: () => undefined,
  req: { json: async () => body },
  json: (obj, status = 200) => ({ status, body: obj }),
});

describe('18+ signup gate', () => {
  it('register: underage DOB gets a 400 before touching the database', async () => {
    const res = await registerUserHandler(fakeCtx({ email: 'kid@example.com', date_of_birth: KID }));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/18 or older/);
    expect(requests.length).toBe(0);
  });

  it('register: adult DOB lands on the new row', async () => {
    const res = await registerUserHandler(fakeCtx({ email: 'adult@example.com', date_of_birth: ADULT }));
    expect(res.status).toBe(200);
    const insert = requests.find((r) => r.method === 'POST');
    expect(insert.body.date_of_birth).toBe(ADULT);
  });

  it('register: pre-DOB logins without a DOB keep working', async () => {
    const res = await registerUserHandler(fakeCtx({ email: 'veteran@example.com' }));
    expect(res.status).toBe(200);
  });

  it('signup: underage DOB gets a 400 before creating any account', async () => {
    const res = await signupHandler(fakeCtx({
      email: 'kid@example.com', password: 'Longenough1!', fullName: 'Kid Kid', dateOfBirth: KID,
    }));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/18 or older/);
    expect(requests.length).toBe(0);
  });
});
