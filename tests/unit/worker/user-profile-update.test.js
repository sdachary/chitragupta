// KAN-163: `PATCH /api/v1/users/me` updated the row with the whole session
// principal instead of the user's id:
//
//   .eq('id', userId)   where userId was c.get('user')
//
// which sent "[object Object]" to Postgres, and Postgres answered "invalid
// input syntax for type uuid". The read path in the same file already used
// `c.get('user').userId`.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { updateMyProfileHandler } from '../../../api/users/handlers/users.js';

const env = { SUPABASE_URL: 'https://pgrst.example', SUPABASE_SERVICE_ROLE_KEY: 'sk-test', SUPABASE_SCHEMA: 'chitragupta' };

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });

const ctx = (body) => ({
  env,
  get: (key) => (key === 'user' ? { userId: '11111111-1111-4111-8111-111111111111', email: 'a@b.c' } : undefined),
  req: { json: async () => body, header: () => null },
  json: (payload, status) => ({ body: payload, status }),
});

let requests;

beforeEach(() => {
  requests = [];
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ url, method, body });
    if (url.includes('/rest/v1/users') && method === 'PATCH') {
      return json({ id: '11111111-1111-4111-8111-111111111111', ...body });
    }
    return json([]);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('a profile update names the user it is updating', () => {
  it('filters by the user id, not by the session object', async () => {
    const res = await updateMyProfileHandler(ctx({ name: 'New Name' }));

    const request = requests.find(r => r.method === 'PATCH');
    expect(request.url).toContain('/rest/v1/users?');
    expect(request.url).toContain('id=eq.11111111-1111-4111-8111-111111111111');
    expect(request.url).not.toContain('object');
    expect(request.body).toEqual({ name: 'New Name' });
    expect(res.body.success).toBe(true);
  });
});
