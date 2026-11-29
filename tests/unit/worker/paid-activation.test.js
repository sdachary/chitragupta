// ponytail: paid activation was the highest-risk untested path, and walking it
// found the upgrade route dead — rbacMiddleware('canManageSettings') gated it,
// but no role held that permission, so every upgrade (and org edit, and
// scheduled report) 403d for everyone including owners. These drive the real
// handlers with a stubbed fetch standing in for PostgREST, because the bug was
// only ever visible in what the middleware let through and what SQL the
// handler built. The DB-level lifecycle (the daily cap, the trial gate both
// sides, PAID clears trial_end, FREE downgrade renews 14 days) was walked
// against pgtest cgtest on 2026-10-06; these pin the code half of it.
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { upgradeSubscriptionHandler, listPaymentRequestsHandler, decidePaymentRequestHandler } from '../../../public/modules/business/handlers/subscription.js';
import { checkOrgLimit, subscriptionLimitCheck, startOfIstDayIso } from '../../../public/modules/utils/subscription.js';
import { rbacMiddleware } from '../../../public/modules/middleware/auth.js';

const ORG = '8460f7b3-12ea-45aa-9c2e-974d5f55b0c1';
const env = { SUPABASE_URL: 'http://pgrst', SUPABASE_SERVICE_ROLE_KEY: 'sk-test', SUPABASE_SCHEMA: 'chitragupta' };

// Mutable PostgREST. requests[] records every call so tests assert the exact
// queries, not just the outcomes.
let requests;
let orgState;
let monthCount;
let pendingExists;

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  requests = [];
  orgState = { subscription_tier: 'FREE', subscription_status: 'active', subscription_period_end: null, trial_end: '2099-01-01T00:00:00Z' };
  monthCount = 0;
  pendingExists = false;
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    requests.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });

    if (url.includes('/plan_limits')) {
      return json([
        { tier: 'FREE', max_transactions_per_day: 25, max_members: 2, max_organizations: 1 },
        { tier: 'PAID', max_transactions_per_day: -1, max_members: -1, max_organizations: -1 },
      ]);
    }
    if (url.includes('/subscription_pricing')) {
      return json({ tier: 'PAID', billing_cycle: 'annual', price: 9999 });
    }
    if (url.includes('/seller_config')) {
      return json({ legal_name: 'Vayalabs', gstin: null, state_code: '21', tax_mode: 'none', sac_code: '998314' });
    }
    if (url.includes('/organization_gst_config')) {
      return json({ gstin: null });
    }
    if (url.includes('/rpc/next_seller_invoice_number')) {
      return json('VAY/2026-27/000001');
    }
    if (url.includes('/users') && !url.includes('/users/register')) {
      return json({ id: 'x', is_admin: url.includes('id=eq.admin1') });
    }
    if (url.includes('/payment_requests') && method === 'GET') {
      // Single-row fetch carries id=eq.<uuid>; the pending-dupe check is a
      // filtered list and comes back an array.
      if (/[?&]id=eq\./.test(url)) {
        return json({ id: 'r1', business_id: ORG, tier: 'PAID', billing_cycle: 'monthly', amount: 999, utr: 'UTR1', status: 'pending' });
      }
      return json(pendingExists ? [{ id: 'r0', status: 'pending' }] : []);
    }
    if (url.includes('/payment_requests') && method === 'POST') {
      const b = requests[requests.length - 1].body;
      return json({ id: 'r1', ...b });
    }
    if (url.includes('/payment_requests') && method === 'PATCH') {
      return json({});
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
    req: { json: async () => over.body || {}, param: (k) => (over.params || {})[k] },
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

describe('trial cap: 25 transactions a day', () => {
  it('allows the 25th write of the day and blocks the 26th', async () => {
    monthCount = 24;
    expect((await checkOrgLimit(env, ORG, 'transactions')).allowed).toBe(true);
    monthCount = 25;
    const at = await checkOrgLimit(env, ORG, 'transactions');
    expect(at.allowed).toBe(false);
    expect(at).toMatchObject({ current: 25, max: 25, tier: 'FREE' });
  });

  it('counts only today, in IST', async () => {
    await checkOrgLimit(env, ORG, 'transactions');
    const count = requests.find((r) => r.url.includes('/transactions') && r.method === 'HEAD');
    // The window starts at midnight IST, not at midnight UTC and not at the
    // start of the calendar month. PostgREST spells the operator into the
    // value: created_at=gte.<timestamp>.
    const since = new URL(count.url).searchParams.get('created_at').replace(/^gte\./, '');
    expect(new Date(since).toISOString()).toBe(startOfIstDayIso());
  });

  it('answers the cap with 403 + the one paid tier to buy', async () => {
    monthCount = 25;
    const res = await subscriptionLimitCheck(fakeCtx(), 'transactions');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('SUBSCRIPTION_LIMIT_REACHED');
    expect(res.body.upgradeTo).toBe('PAID');
  });
});

describe('upgrade to PAID is request-then-approve, never self-activate', () => {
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

  it('submits a pending request priced from subscription_pricing, tier untouched', async () => {
    const res = await upgradeSubscriptionHandler(upgradeCtx({ tier: 'PAID', billing_cycle: 'annual', payment_ref: 'UTR123' }));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('pending');
    // No tier flip on submit — that happens on approval.
    expect(requests.some((r) => r.method === 'PATCH')).toBe(false);
    const insert = requests.find((r) => r.url.includes('/payment_requests') && r.method === 'POST');
    expect(insert.body).toMatchObject({ tier: 'PAID', billing_cycle: 'annual', amount: 9999, utr: 'UTR123', status: 'pending' });
  });

  it('rejects a second request while one is pending', async () => {
    pendingExists = true;
    const res = await upgradeSubscriptionHandler(upgradeCtx({ tier: 'PAID', payment_ref: 'UTR9' }));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/already pending/);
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

describe('admin approval', () => {
  const adminCtx = (isAdmin, params = {}, body = {}) => fakeCtx({
    store: { user: { userId: isAdmin ? 'admin1' : 'u1' } },
    params, body,
  });

  it('denies non-admins the queue and the decision', async () => {
    expect((await listPaymentRequestsHandler(adminCtx(false))).status).toBe(403);
    const res = await decidePaymentRequestHandler(adminCtx(false, { requestId: 'r1' }, { decision: 'approve' }));
    expect(res.status).toBe(403);
    expect(requests.some((r) => r.method === 'PATCH')).toBe(false);
  });

  it('lists pending requests for admins', async () => {
    const res = await listPaymentRequestsHandler(adminCtx(true));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.requests)).toBe(true);
  });

  it('env-allowlisted admins bypass the DB flag check entirely', async () => {
    const c = fakeCtx({ store: { user: { userId: 'u9', isAdminByEnv: true } } });
    const res = await listPaymentRequestsHandler(c);
    expect(res.status).toBe(200);
    expect(requests.some((r) => r.url.includes('/users'))).toBe(false);
  });

  it('approval flips PAID, clears trial_end, records the UTR', async () => {
    const res = await decidePaymentRequestHandler(adminCtx(true, { requestId: 'r1' }, { decision: 'approve' }));
    expect(res.status).toBe(200);
    const patch = requests.find((r) => r.url.includes('/businesses') && r.method === 'PATCH');
    expect(patch.body).toEqual({ subscription_tier: 'PAID', trial_end: null });
    const marked = requests.find((r) => r.url.includes('/payment_requests') && r.method === 'PATCH');
    expect(marked.body.status).toBe('approved');
    const event = requests.find((r) => r.url.includes('/subscription_events'));
    expect(event.body.reason).toContain('UTR1');
  });

  it('approval issues the invoice before the tier flips', async () => {
    // A customer who has paid must never be left without the document that
    // proves it. So the invoice is allocated first, and a failure to allocate
    // one stops the activation rather than silently skipping it.
    const res = await decidePaymentRequestHandler(adminCtx(true, { requestId: 'r1' }, { decision: 'approve' }));
    expect(res.status).toBe(200);
    const marked = requests.find((r) => r.url.includes('/payment_requests') && r.method === 'PATCH');
    expect(marked.body.invoice_number).toBe('VAY/2026-27/000001');
    // Unregistered seller: a Bill of Supply with no tax and no GSTIN.
    expect(marked.body.invoice_type).toBe('bill_of_supply');
    expect(marked.body.tax_mode).toBe('none');
    expect(marked.body.total_tax).toBe(0);
    expect(marked.body.place_of_supply).toBe('21');

    const rpcAt = requests.findIndex((r) => r.url.includes('/rpc/next_seller_invoice_number'));
    const patchAt = requests.findIndex((r) => r.url.includes('/businesses') && r.method === 'PATCH');
    expect(rpcAt).toBeGreaterThanOrEqual(0);
    expect(rpcAt).toBeLessThan(patchAt);
  });

  it('rejection marks without touching the tier', async () => {
    const res = await decidePaymentRequestHandler(adminCtx(true, { requestId: 'r1' }, { decision: 'reject' }));
    expect(res.status).toBe(200);
    expect(requests.some((r) => r.url.includes('/businesses'))).toBe(false);
    const marked = requests.find((r) => r.url.includes('/payment_requests') && r.method === 'PATCH');
    expect(marked.body.status).toBe('rejected');
  });

  it('unlocks writes after approval without counting', async () => {
    await decidePaymentRequestHandler(adminCtx(true, { requestId: 'r1' }, { decision: 'approve' }));
    requests.length = 0;
    orgState.subscription_tier = 'PAID';
    monthCount = 150;
    const result = await checkOrgLimit(env, ORG, 'transactions');
    expect(result).toMatchObject({ allowed: true, max: -1, tier: 'PAID' });
    expect(requests.some((r) => r.method === 'HEAD')).toBe(false);
  });
});
