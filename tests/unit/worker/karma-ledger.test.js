// KAN-163: the karma and vishwakarma handlers wrote columns the ledger does
// not have. `category`, `date` and `metadata` were none of them on
// `chitragupta.transactions`, so every karma task failed with:
//
//   Could not find the 'category' column of 'transactions' in the schema cache
//
// These pin the row the ledger can actually hold: the direction is `type`
// (checked against five values), the date is `created_at`, the money is in
// paise as well as rupees (the project's money rule), and the provenance is
// `metadata`.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import {
  createKarmaTransactionHandler,
  createKarmaPayoutHandler,
  createVishwakarmaAssetHandler,
  getKarmaTaxSummaryHandler,
  getComplianceReportHandler,
  getSyncKeyHandler,
  rotateSyncKeyHandler,
  karmaSyncHandler,
} from '../../../api/users/handlers/integrations.js';
import { hash } from '../../../api/utils/auth-local.js';

const env = { SUPABASE_URL: 'https://pgrst.example', SUPABASE_SERVICE_ROLE_KEY: 'sk-test', SUPABASE_SCHEMA: 'chitragupta' };

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });

const ctx = ({ body = {}, org = 'org-1', headers = {}, env: envOverride = {} } = {}) => ({
  env: { ...env, ...envOverride },
  get: (key) => (key === 'organizationId' ? org : key === 'user' ? { userId: 'user-1' } : undefined),
  req: { json: async () => body, header: (h) => headers[h] },
  json: (payload, status) => ({ body: payload, status }),
});

let requests;
let rows;
let members;
let syncKeys;

beforeEach(() => {
  requests = [];
  rows = [];
  members = [];
  syncKeys = [];

  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ url, method, body });

    if (url.includes('/rest/v1/transactions') && method === 'POST') {
      return json({ id: 'txn-1', ...body });
    }
    if (url.includes('/rest/v1/transactions')) return json(rows);
    if (url.includes('/rest/v1/workspace_members')) return json(members);
    if (url.includes('/rest/v1/sync_keys') && method === 'POST') {
      return json({ id: 'key-1', created_at: new Date().toISOString(), ...body });
    }
    if (url.includes('/rest/v1/sync_keys')) {
      // The lookup is by the hash of the presented key.
      const wanted = /key_hash=eq\.([^&]+)/.exec(url);
      const hashWanted = wanted ? decodeURIComponent(wanted[1]) : null;
      return json(hashWanted ? syncKeys.filter(k => k.key_hash === hashWanted) : syncKeys);
    }
    return json([]);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

const posted = () => requests.find(r => r.method === 'POST' && r.url.includes('/rest/v1/transactions'));

describe('a karma task reaches the ledger', () => {
  it('writes the columns the ledger has, in paise as well as rupees', async () => {
    const res = await createKarmaTransactionHandler(ctx({
      body: { task_id: 'T-1', task_type: 'compute', amount: 100, worker_id: 'w-1', completed_at: '2026-12-04T10:00:00.000Z' },
    }));

    const row = posted().body;
    expect(row.type).toBe('income');
    expect(row.amount).toBe(100);
    expect(row.amount_paise).toBe(10000);
    expect(row.created_at).toBe('2026-12-04T10:00:00.000Z');
    expect(row.gst_rate).toBe(18);
    expect(row.taxable_value_paise).toBe(10000);
    expect(row.metadata).toEqual({ category: 'compute', task_id: 'T-1', worker_id: 'w-1', source: 'karma' });
    expect(res.body.success).toBe(true);
  });

  it('writes no column the table does not have', async () => {
    await createKarmaTransactionHandler(ctx({ body: { task_id: 'T-1', task_type: 'compute', amount: 100 } }));

    const row = posted().body;
    expect(row.category).toBeUndefined();
    expect(row.date).toBeUndefined();
  });

  it('refuses a date that does not parse instead of writing a broken row', async () => {
    const res = await createKarmaTransactionHandler(ctx({
      body: { task_id: 'T-1', task_type: 'compute', amount: 100, completed_at: 'yesterday' },
    }));

    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/completed_at/);
    expect(posted()).toBeUndefined();
  });
});

describe('a payout is a withdrawal, and the ledger keeps it positive', () => {
  it('writes a type the table allows and a positive amount', async () => {
    await createKarmaPayoutHandler(ctx({ body: { worker_id: 'w-1', amount: 500, upi_id: 'worker@bank' } }));

    const row = posted().body;
    expect(row.type).toBe('withdrawal');
    expect(row.amount).toBe(500);
    expect(row.amount_paise).toBe(50000);
    expect(row.amount_received_by).toBe('worker@bank');
    expect(row.metadata.source).toBe('karma');
  });

  it('does not put a worker name into a uuid column', async () => {
    await createKarmaPayoutHandler(ctx({ body: { worker_id: 'w-1', amount: 500 } }));

    expect(posted().body.partner_id).toBeNull();
  });

  it('points at the member of this org, because that is what partner_id is', async () => {
    const workerId = '11111111-1111-4111-8111-111111111111';
    members = [{ id: 'member-1' }];

    await createKarmaPayoutHandler(ctx({ body: { worker_id: workerId, amount: 500 } }));

    expect(posted().body.partner_id).toBe('member-1');
    const lookup = requests.find(r => r.url.includes('/rest/v1/workspace_members'));
    expect(lookup.url).toContain(`workspace_id=eq.org-1`);
  });

  it('leaves the partner empty when the worker is not a member of this org', async () => {
    const workerId = '22222222-2222-4222-8222-222222222222';
    members = [];

    const res = await createKarmaPayoutHandler(ctx({ body: { worker_id: workerId, amount: 500 } }));

    expect(res.body.success).toBe(true);
    expect(posted().body.partner_id).toBeNull();
    expect(posted().body.metadata.worker_id).toBe(workerId);
  });

  it('deducts TDS only above the threshold, and says which one', async () => {
    const small = await createKarmaPayoutHandler(ctx({ body: { worker_id: 'w-1', amount: 1000 } }));
    expect(small.body.tds.applicable).toBe(false);
    expect(small.body.tds.amount).toBe(0);

    const large = await createKarmaPayoutHandler(ctx({ body: { worker_id: 'w-1', amount: 40000 } }));
    expect(large.body.tds.applicable).toBe(true);
    expect(large.body.tds.amount).toBe(4000);
  });
});

describe('a vishwakarma asset is a cost against the workspace', () => {
  it('writes an expense dated when it was bought', async () => {
    await createVishwakarmaAssetHandler(ctx({
      body: { asset_id: 'a-1', asset_type: 'lathe', cost: 250, purchase_date: '2026-12-01' },
    }));

    const row = posted().body;
    expect(row.type).toBe('expense');
    expect(row.amount).toBe(250);
    expect(row.amount_paise).toBe(25000);
    expect(row.created_at).toBe('2026-12-01T00:00:00.000Z');
    expect(row.metadata.source).toBe('vishwakarma');
  });
});

describe('the reports read the ledger that is actually there', () => {
  it('counts the compute rows, with the same TDS rule the write path applies', async () => {
    rows = [
      { type: 'income', amount: 100, cgst_amount: 9, sgst_amount: 9, metadata: { category: 'compute', source: 'karma' } },
      { type: 'withdrawal', amount: 40000, metadata: { category: 'compute', source: 'karma' } },
      { type: 'income', amount: 999, metadata: { category: 'infrastructure', source: 'vishwakarma' } },
    ];

    const res = await getKarmaTaxSummaryHandler(ctx());

    expect(res.body.income).toBe(100);
    expect(res.body.payouts).toBe(40000);
    expect(res.body.gst_collected).toBe(18);
    expect(res.body.tds_deducted).toBe(4000);
    expect(res.body.net_profit).toBe(-39900);
    expect(res.body.transactions_count).toBe(2);
  });

  it('splits the ledger by the source the row carries', async () => {
    rows = [
      { type: 'income', amount: 100, metadata: { source: 'karma' } },
      { type: 'expense', amount: 50, metadata: { source: 'vishwakarma' } },
      { type: 'income', amount: 7, metadata: null },
    ];

    const res = await getComplianceReportHandler(ctx());

    expect(res.body.sources).toEqual({ karma: 100, vishwakarma: 50, other: 7 });
    expect(res.body.total_transactions).toBe(3);
  });
});

describe('the machine-to-machine sync', () => {
  // The credential lives in the database now (KAN-166): hashed, expiring and
  // scoped to one workspace. It used to live in a Cloudflare KV namespace
  // that production never had - so the key handed to the caller was minted
  // per request and failed the moment it was used.
  const aKey = async (plaintext, workspaceId, expiresInDays = 30) => ({
    id: 'key-1',
    key_hash: await hash(plaintext),
    workspace_id: workspaceId,
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + expiresInDays * 86400000).toISOString(),
    rotated_at: null,
  });

  it('mints a key for the workspace it was asked for, and stores only its hash', async () => {
    const res = await getSyncKeyHandler(ctx({ org: 'org-1' }));

    expect(res.body.current_key).toBeTruthy();
    expect(res.body.workspace_id).toBe('org-1');
    const row = requests.find(r => r.method === 'POST' && r.url.includes('/rest/v1/sync_keys')).body;
    expect(row.workspace_id).toBe('org-1');
    expect(row.key_hash).not.toBe(res.body.current_key);
    expect(row.key_hash).toBe(await hash(res.body.current_key));
  });

  it('refuses to mint a key without a workspace', async () => {
    const res = await getSyncKeyHandler(ctx({ org: null }));

    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/org_id/);
  });

  it('writes into the workspace the key was minted for', async () => {
    syncKeys = [await aKey('key-1', '11111111-1111-4111-8111-111111111111')];

    const res = await karmaSyncHandler(ctx({
      body: { month: '2026-12', total_commission: 100 },
      headers: { Authorization: 'Bearer key-1' },
    }));

    expect(res.body.success).toBe(true);
    const row = posted().body;
    expect(row.workspace_id).toBe('11111111-1111-4111-8111-111111111111');
    expect(row.amount_paise).toBe(10000);
    expect(row.metadata.source).toBe('karma');
  });

  it('rejects a key it does not know', async () => {
    syncKeys = [await aKey('key-1', 'org-1')];

    const res = await karmaSyncHandler(ctx({
      body: { month: '2026-12', total_commission: 100 },
      headers: { Authorization: 'Bearer wrong' },
    }));

    expect(res.status).toBe(401);
    expect(posted()).toBeUndefined();
  });

  it('rejects an expired key', async () => {
    syncKeys = [await aKey('key-1', 'org-1', -1)];

    const res = await karmaSyncHandler(ctx({
      body: { month: '2026-12', total_commission: 100 },
      headers: { Authorization: 'Bearer key-1' },
    }));

    expect(res.status).toBe(401);
    expect(posted()).toBeUndefined();
  });

  it('rotates: a new key, and the old one keeps working for a week', async () => {
    syncKeys = [await aKey('key-1', 'org-1')];

    const res = await rotateSyncKeyHandler(ctx({ headers: { Authorization: 'Bearer key-1' } }));

    expect(res.body.success).toBe(true);
    expect(res.body.current_key).not.toBe('key-1');
    expect(res.body.workspace_id).toBe('org-1');
    const update = requests.find(r => r.method === 'PATCH' && r.url.includes('/rest/v1/sync_keys'));
    expect(update).toBeTruthy();
    expect(new Date(update.body.expires_at).getTime()).toBeLessThanOrEqual(Date.now() + 7 * 86400000 + 1000);
  });

  it('refuses to rotate on a key it does not know', async () => {
    syncKeys = [];

    const res = await rotateSyncKeyHandler(ctx({ headers: { Authorization: 'Bearer wrong' } }));

    expect(res.status).toBe(401);
  });
});
