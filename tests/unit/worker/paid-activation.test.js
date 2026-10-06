// ponytail: paid activation was the highest-risk untested path, and walking it
// found the upgrade route dead — rbacMiddleware('canManageSettings') gated it,
// but no role held that permission, so every upgrade (and org edit, and
// scheduled report) 403d for everyone including owners. These drive the real
// handlers with a stubbed fetch standing in for PostgREST, because the bug was
// only ever visible in what the middleware let through and what SQL the
// handler built. The DB-level lifecycle (cap at exactly 100, trial gate both
// sides, PAID clears trial_end, FREE downgrade renews 14 days) was walked
// against pgtest cgtest on 2026-10-06; these pin the code half of it.
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { upgradeSubscriptionHandler } from '../../../public/modules/business/handlers/subscription.js';
import { checkOrgLimit, subscriptionLimitCheck } from '../../../public/modules/utils/subscription.js';
import { rbacMiddleware } from '../../../public/modules/middleware/auth.js';

const ORG = '8460f7b3-12ea-45aa-9c2e-974d5f55b0c1';
const env = { SUPABASE_URL: 'http://pgrst', SUPABASE_SERVICE_ROLE_KEY: 'sk-test', SUPABASE_SCHEMA: 'chitragupta' };

// Mutable PostgREST. requests[] records every call so tests assert the exact
// queries, not just the outcomes.
let requests;
let orgState;
let monthCount;

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  requests = [];
  orgState = { subscription_tier: 'FREE', subscription_status: 'active', subscription_period_end: null, trial_end: '2099-01-01T00:00:00Z' };
  monthCount = 0;
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    requests.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });

    if (url.includes('/plan_limits')) {
      return json([
        { tier: 'FREE', max_transactions: 100, max_members: 5, max_organizations: 1 },
        { tier: 'PAID', max_transactions: -1, max_members: -1, max_organizations: -1 },
      ]);
    }
    if (url.includes('/businesses') && method === 'PATCH') {
      const patch = JSON.parse(init.body);
      Object.assign(orgState, patch);
      return json({ ...orgState });
    }
    if (url.includes('/businesses')) {
      if (method === 'HEAD') return new Response(null, { headers: { 'content-range': `*/${monthCount}` } });
      return json({ ...orgState });
    }
    if (url.includes('/transactions') && method === 'HEAD') {
      return new Response(null, { headers: { 'content-range': `*/${monthCount}` } });
    }
    if (url.includes('/subscription_events')) {
      return json([requests[requests.length - 1].body]);
    }
    return json([]);
  });
});

const fakeCtx = (over = {}) => {
  const store = { organizationId: ORG, ...over.store };
  return {
    env,
    get: (k) => store[k],
    set: (k, v) => { store[k] = v; },
    req: { json: async () => over.body || {} },
    json: (obj, status = 200) => ({ status, body: obj }),
  };
};

describe('rbac gates settings routes by role', () => {
  const run = async (role, withMembership = true) => {
    const c = fakeCtx({ store: { user: { userId: 'u1', role: 'MEMBER' }, ...(withMembership ? { membership: { role } } : {}) } });
    let nexted = false;
    const res = await rbacMiddleware('canManageSettings')(c, async () => { nexted = true; });
    return { nexted, res };
  };

  it('lets OWNER and ADMIN through', async () => {
    for (const role of ['OWNER', 'ADMIN']) {
      const { nexted } = await run(role);
      expect(nexted).toBe(true);
    }
  });

  it('stops MEMBER with INSUFFICIENT_PERMISSION', async () => {
    const { nexted, res } = await run('MEMBER');
    expect(nexted).toBe(false);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSION');
  });
});

describe('trial cap: 100 transactions, whichever ends first', () => {
  it('allows the 99th write and blocks the 101st', async () => {
    monthCount = 99;
    expect((await checkOrgLimit(env, ORG, 'transactions')).allowed).toBe(true);
    monthCount = 100;
    const at = await checkOrgLimit(env, ORG, 'transactions');
    expect(at.allowed).toBe(false);
    expect(at).toMatchObject({ current: 100, max: 100, tier: 'FREE' });
  });

  it('answers the cap with 403 + the one paid tier to buy', async () => {
    monthCount = 100;
    const res = await subscriptionLimitCheck(fakeCtx(), 'transactions');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('SUBSCRIPTION_LIMIT_REACHED');
    expect(res.body.upgradeTo).toBe('PAID');
  });
});

describe('upgrade to PAID', () => {
  const upgradeCtx = (body) => fakeCtx({
    store: { organization: { ...orgState }, user: { userId: 'u1' } },
    body,
  });

  it('refuses without a payment reference — the UTR is the receipt', async () => {
    const res = await upgradeSubscriptionHandler(upgradeCtx({ tier: 'PAID' }));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/Payment reference/);
    expect(requests.some((r) => r.method === 'PATCH')).toBe(false);
  });

  it('applies tier PAID, clears trial_end, records the UTR', async () => {
    const res = await upgradeSubscriptionHandler(upgradeCtx({ tier: 'PAID', payment_ref: 'UTR123' }));
    expect(res.status).toBe(200);
    expect(res.body.tier).toBe('PAID');
    const patch = requests.find((r) => r.method === 'PATCH');
    expect(patch.body).toEqual({ subscription_tier: 'PAID', trial_end: null });
    const event = requests.find((r) => r.url.includes('subscription_events'));
    expect(event.body).toMatchObject({ from_tier: 'FREE', to_tier: 'PAID' });
    expect(event.body.reason).toContain('UTR123');
  });

  it('unlocks writes after upgrade without counting', async () => {
    const base = fakeCtx({ store: { organization: { ...orgState } } });
    await upgradeSubscriptionHandler({ ...base, req: { json: async () => ({ tier: 'PAID', payment_ref: 'UTR1' }) } });
    requests.length = 0;
    monthCount = 150;
    const result = await checkOrgLimit(env, ORG, 'transactions');
    expect(result).toMatchObject({ allowed: true, max: -1, tier: 'PAID' });
    expect(requests.some((r) => r.method === 'HEAD')).toBe(false);
  });

  it('rejects re-upgrading and renews 14 days on downgrade', async () => {
    orgState.subscription_tier = 'PAID';
    orgState.trial_end = null;
    const again = await upgradeSubscriptionHandler(upgradeCtx({ tier: 'PAID', payment_ref: 'UTR2' }));
    expect(again.status).toBe(400);
    const down = await upgradeSubscriptionHandler(upgradeCtx({ tier: 'FREE' }));
    expect(down.status).toBe(200);
    const patch = requests.find((r) => r.method === 'PATCH' && r.body.subscription_tier === 'FREE');
    expect(new Date(patch.body.trial_end).getTime()).toBeGreaterThan(Date.now() + 13 * 24 * 3600 * 1000);
  });
});
