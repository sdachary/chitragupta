// Email verification and the mails that were never sent (KAN-124).
// The magic-link tokens were issued but never delivered: a sign-up or a reset
// produced a token nobody received, so `users.email_verified` stayed false.
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import {
  sendVerificationEmail,
  sendPasswordResetEmail,
  redeemVerificationToken,
  issueMagicLink,
} from '../../../api/utils/auth-local.js';
import { verifyEmailHandler } from '../../../api/auth/handlers/verification.js';

const env = {
  SUPABASE_URL: 'https://api.vayalabs.in',
  SUPABASE_SERVICE_ROLE_KEY: 'test-key',
  RESEND_API_KEY: 're_test',
  APP_URL: 'https://chitragupta.vayalabs.in',
};

let requests;
let rows;

const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  requests = [];
  rows = [];
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const method = init.method || 'GET';
    requests.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined, raw: init.body });

    if (url.startsWith('https://api.resend.com')) return json({ id: 'email-1' }, 200);

    if (url.includes('/magic_links')) {
      if (method === 'POST') {
        rows.push({ id: `ml-${rows.length + 1}`, ...requests[requests.length - 1].body });
        return new Response('', { status: 201 });
      }
      if (method === 'PATCH') {
        return json({ id: 'ml-1', used_at: new Date().toISOString() });
      }
      const row = rows.find((r) => !r.used_at);
      if (!row) return new Response('', { status: 406 });
      return json(row);
    }

    if (url.includes('/users')) {
      if (method === 'PATCH') return json({ id: 'u1', email_verified: true });
      return json({ id: 'u1', email: 'user@example.com' });
    }

    return json({});
  });
});

const ctx = (body) => ({
  env,
  req: { json: async () => body },
  json: (obj, status = 200) => ({ status, body: obj }),
});

describe('verification mail', () => {
  it('mails a verification link that points at the verify page', async () => {
    await sendVerificationEmail(env, { email: 'user@example.com', name: 'User' });

    const mail = requests.find((r) => r.url.startsWith('https://api.resend.com'));
    expect(mail).toBeDefined();
    expect(mail.body.to).toBe('user@example.com');
    expect(mail.body.html).toContain('/auth/verify-email?token=');
    expect(mail.body.text).toContain('/auth/verify-email?token=');

    // The token in the mail is the one that was stored — hashed.
    const stored = rows.find((r) => r.purpose === 'verify');
    expect(stored).toBeDefined();
    expect(stored.token_hash).not.toContain('token=');
  });

  it('mails a password-reset link that points at the reset page', async () => {
    await sendPasswordResetEmail(env, 'user@example.com', 'User');

    const mail = requests.find((r) => r.url.startsWith('https://api.resend.com'));
    expect(mail.body.html).toContain('/auth/reset-password?token=');
  });
});

describe('redeeming a verification token', () => {
  it('marks the address verified', async () => {
    const token = await issueMagicLink(env, 'user@example.com', 'verify');
    expect(await redeemVerificationToken(env, token)).toBe(true);

    const patch = requests.find((r) => r.url.includes('/users') && r.method === 'PATCH');
    expect(patch.body.email_verified).toBe(true);
    expect(patch.body.email_verified_at).toBeTruthy();
  });

  it('refuses an unknown token', async () => {
    expect(await redeemVerificationToken(env, 'nope')).toBe(false);
  });
});

describe('POST /api/auth/verify-email', () => {
  it('rejects a request without a token', async () => {
    const res = await verifyEmailHandler(ctx({}));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/token required/i);
  });

  it('verifies the address and reports success', async () => {
    const token = await issueMagicLink(env, 'user@example.com', 'verify');
    const res = await verifyEmailHandler(ctx({ token }));
    expect(res.status).toBe(200);
    expect(res.body.verified).toBe(true);
  });

  it('answers 400 for an expired or unknown token, not 500', async () => {
    const res = await verifyEmailHandler(ctx({ token: 'bogus' }));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/Invalid or expired/i);
  });
});
