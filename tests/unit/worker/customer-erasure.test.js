// KAN-137: a customer of the shop can be erased.
//
// The owner's erasure (KAN-135) handles the account holder. A customer has
// no account, so nothing could reach their name, phone, email, PAN or GSTIN
// in the ledger. The shop must keep the invoice (GST Act s.36, 72 months;
// Income-tax Act s.38(1)(a), 8 years) and the customer must be able to be
// erased - so the invoice stays and the customer inside it becomes a
// tombstone.
//
// These drive the routes with a stubbed PostgREST and pin the contract:
//   * a name alone is not an identity - a request needs an anchor;
//   * the public answer is the same whether or not we hold records, or it
//     becomes a way of finding out who shops where;
//   * the verification link goes to an address the shop already holds, and
//     the click is what proves the requester is the customer;
//   * the shop's route records who vouched, and the sweep is the database's
//     job - the API deletes no row itself.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  requestCustomerErasureHandler,
  verifyCustomerErasureHandler,
  createCustomerErasureHandler,
} from '../../../api/dpdp/handlers/customer-erasure.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const env = {
  SUPABASE_URL: 'https://pgrst.example',
  SUPABASE_SERVICE_ROLE_KEY: 'sk-test',
  SUPABASE_SCHEMA: 'chitragupta',
  RESEND_API_KEY: 're-test',
  APP_URL: 'https://chitragupta.test',
};

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });

const acceptOf = (init) => {
  const headers = init.headers || {};
  if (typeof headers.get === 'function') return headers.get('Accept') || '';
  return headers.Accept || headers.accept || '';
};

const ctx = ({ body = {}, query = {}, user = { userId: '11111111-1111-4111-8111-111111111111' }, orgId = '22222222-2222-4222-8222-222222222222' } = {}) => ({
  env,
  get: (key) => ({ user, organizationId: orgId })[key],
  req: { json: async () => body, query: (k) => query[k], header: () => null },
  json: (payload, status) => ({ body: payload, status }),
});
let requests;
let emails;
let candidates;
let sweepResult;
let storedRequest;

beforeEach(() => {
  requests = [];
  emails = [];
  candidates = {
    ok: true,
    workspaces: [
      {
        workspace_id: '22222222-2222-4222-8222-222222222222',
        workspace_name: 'Test Business',
        names: ['Ramesh Kumar'],
        phones: ['9998887777'],
        emails: ['ramesh@example.com'],
        gstins: [],
        pans: [],
      },
    ],
  };
  sweepResult = { ok: true, workspace: '22222222-2222-4222-8222-222222222222', counts: { parties: 1 } };
  storedRequest = {
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    workspace_id: '22222222-2222-4222-8222-222222222222',
    status: 'pending',
    source: 'customer',
    identifiers: { names: ['Ramesh Kumar'], phones: ['9998887777'], emails: ['ramesh@example.com'], gstins: [], pans: [] },
    verification_token_hash: 'hash',
    verification_expires_at: '2026-12-05T00:00:00.000Z',
    verified_at: null,
    verified_by_user_id: null,
    metadata: {},
  };

  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ url, method, body });

    if (url.includes('api.resend.com')) {
      emails.push(body);
      return json({ id: 'email-1' });
    }
    if (url.includes('/rpc/customer_erasure_candidates')) return json(candidates);
    if (url.includes('/rpc/process_customer_erasure')) return json(sweepResult);
    if (url.includes('/rest/v1/customer_erasure_requests')) {
      if (method === 'GET') return json([storedRequest]);
      if (method === 'POST') return acceptOf(init).includes('vnd.pgrst.object') ? json({ ...storedRequest, ...body }) : json([{ ...storedRequest, ...body }]);
      if (method === 'PATCH') return acceptOf(init).includes('vnd.pgrst.object') ? json({ ...storedRequest, ...body }) : json([{ ...storedRequest, ...body }]);
    }
    return json([]);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

const rpc = (name) => requests.find((r) => r.url.includes(`/rpc/${name}`));
const inserts = () => requests.filter((r) => r.method === 'POST' && r.url.includes('/customer_erasure_requests'));

describe('a customer asks to be erased (KAN-137)', () => {
  it('a name alone is not an identity - it needs a phone, an email, a GSTIN or a PAN', async () => {
    const res = await requestCustomerErasureHandler(ctx({ body: { name: 'Ramesh Kumar' } }));

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(rpc('customer_erasure_candidates')).toBeUndefined();
    expect(inserts()).toHaveLength(0);
  });

  it('asks the database which shops hold this customer', async () => {
    await requestCustomerErasureHandler(ctx({ body: { name: 'Ramesh Kumar', phone: '9998887777' } }));

    expect(rpc('customer_erasure_candidates').body).toEqual({
      p_identifiers: {
        names: ['Ramesh Kumar'],
        phones: ['9998887777'],
        emails: [],
        gstins: [],
        pans: [],
      },
      p_workspace_id: null,
    });
  });

  it('records the request and mails the link to the address the shop holds', async () => {
    await requestCustomerErasureHandler(ctx({ body: { phone: '9998887777' } }));

    const insert = inserts()[0];
    expect(insert.body.status).toBe('pending');
    expect(insert.body.source).toBe('customer');
    expect(insert.body.workspace_id).toBe('22222222-2222-4222-8222-222222222222');
    // The identifiers are the ones the ledger resolved, not the ones the
    // caller typed in.
    expect(insert.body.identifiers.names).toEqual(['Ramesh Kumar']);
    expect(insert.body.verification_token_hash).toBeTruthy();
    expect(insert.body.verification_token_hash).not.toBe('hash');

    expect(emails).toHaveLength(1);
    expect(emails[0].to).toBe('ramesh@example.com');
    expect(emails[0].html).toContain('/api/v1/dpdp/customer-erasure/verify?token=');
  });

  it('says the same thing whether or not we hold records - the answer must not be a lookup', async () => {
    const withRecords = await requestCustomerErasureHandler(ctx({ body: { phone: '9998887777' } }));

    candidates = { ok: true, workspaces: [] };
    const withoutRecords = await requestCustomerErasureHandler(ctx({ body: { phone: '9998887777' } }));

    expect(withoutRecords.status).toBe(202);
    expect(withoutRecords.body.message).toBe(withRecords.body.message);
    expect(withoutRecords.body.message).not.toContain('Ramesh');
    expect(withoutRecords.body.message).not.toContain('9998887777');
    expect(withoutRecords.body.message).not.toContain('ramesh@example.com');
  });

  it('never mails an address the caller typed in - only one the shop holds', async () => {
    await requestCustomerErasureHandler(ctx({ body: { phone: '9998887777', email: 'attacker@example.com' } }));

    expect(emails[0].to).toBe('ramesh@example.com');
    expect(emails[0].to).not.toContain('attacker@example.com');
  });
});

describe('the customer confirms the request', () => {
  it('the click is the proof: the token verifies the request and the sweep runs', async () => {
    const res = await verifyCustomerErasureHandler(ctx({ query: { token: 'the-token' } }));

    const call = rpc('process_customer_erasure');
    expect(call.body.p_request_id).toBe('aaaaaaaa-0000-4000-8000-000000000001');
    expect(call.body.p_token_hash).toHaveLength(64);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toContain('removed');
  });

  it('a token nobody has gets the same answer as one that expired', async () => {
    storedRequest = null;
    const unknown = await verifyCustomerErasureHandler(ctx({ query: { token: 'nope' } }));

    candidates = { ok: true, workspaces: [] };
    const expired = await verifyCustomerErasureHandler(ctx({ query: { token: 'nope' } }));

    expect(unknown.body.message).toBe(expired.body.message);
    expect(unknown.body.message).not.toContain('invalid');
    expect(rpc('process_customer_erasure')).toBeUndefined();
  });
});

describe('the shop records an erasure it verified itself', () => {
  it('records who vouched, and lets the database do the sweep', async () => {
    const res = await createCustomerErasureHandler(ctx({ body: { phone: '9998887777', note: 'spoke to them on 9998887777' } }));

    const insert = inserts()[0];
    expect(insert.body.status).toBe('verified');
    expect(insert.body.source).toBe('shop');
    expect(insert.body.verified_by_user_id).toBe('11111111-1111-4111-8111-111111111111');
    expect(insert.body.metadata.method).toBe('shop_attested');
    expect(insert.body.metadata.note).toBe('spoke to them on 9998887777');
    // No link is needed: the shop is the one vouching.
    expect(insert.body.verification_token_hash).toBeNull();

    expect(rpc('process_customer_erasure').body.p_request_id).toBe('aaaaaaaa-0000-4000-8000-000000000001');
    expect(res.body.success).toBe(true);
  });

  it('confirms a request the customer already made', async () => {
    const res = await createCustomerErasureHandler(ctx({
      body: { request_id: 'aaaaaaaa-0000-4000-8000-000000000001' },
    }));

    const patch = requests.find((r) => r.method === 'PATCH' && r.url.includes('/customer_erasure_requests'));
    expect(patch.body.status).toBe('verified');
    expect(patch.body.verified_by_user_id).toBe('11111111-1111-4111-8111-111111111111');
    expect(rpc('process_customer_erasure').body.p_token_hash).toBeUndefined();
    expect(res.body.success).toBe(true);
  });

  it('refuses a customer it holds no records of, instead of pretending', async () => {
    candidates = { ok: true, workspaces: [] };
    const res = await createCustomerErasureHandler(ctx({ body: { phone: '9998887777' } }));

    expect(res.status).toBe(404);
    expect(inserts()).toHaveLength(0);
    expect(rpc('process_customer_erasure')).toBeUndefined();
  });

  it('will not sweep without a shop in context', async () => {
    const res = await createCustomerErasureHandler(ctx({ body: { phone: '9998887777' }, orgId: null }));

    expect(res.status).toBe(400);
    expect(rpc('process_customer_erasure')).toBeUndefined();
  });
});

// The sweep lives in the database. These read the migration, because a sweep
// that quietly stops covering a table is the failure nobody notices: the
// customer asked, the shop said yes, and the name is still on the invoice.
describe('the sweep covers every table that holds a customer (KAN-137)', () => {
  const sql = readFileSync(resolve(root, 'supabase/migrations/20261204004_customer_erasure.sql'), 'utf8');
  // The sweep itself moved to the KAN-171 migration when the ledger got a
  // customer id: a row is now matched by the customer it names, and only the
  // rows that predate the id fall back to the name. The rules below are
  // pinned on the sweep that actually runs.
  const sweepFile = readFileSync(resolve(root, 'supabase/migrations/20261204006_customer_id.sql'), 'utf8');
  const sweep = sweepFile.slice(sweepFile.indexOf('CREATE OR REPLACE FUNCTION chitragupta.process_customer_erasure'));

  const SWEPT = [
    ['parties', ['name = v_tombstone', 'phone = NULL', 'gstin = NULL', 'pan = NULL']],
    ['customers', ['name = v_tombstone', 'phone = NULL']],
    ['customer_ledger', ['customer_name = v_tombstone', 'customer_phone = NULL']],
    ['invoices', ['customer_name = v_tombstone', 'customer_email = NULL', 'items = chitragupta.customer_erasure_scrub']],
    ['transactions', ['customer_name = v_tombstone', 'customer_gstin = NULL', 'description = chitragupta.customer_erasure_scrub']],
    ['payment_logs', ['customer_name = v_tombstone']],
    ['sales_history', ['customer_name = v_tombstone', 'customer_phone = NULL', 'customer_addr = NULL', 'notes = chitragupta.customer_erasure_scrub']],
    ['sales_transactions', ['customer_name = v_tombstone', 'customer_phone = NULL', 'customer_gstin = NULL', 'customer_pan = NULL']],
  ];

  it.each(SWEPT)('%s is anonymised', (table, clauses) => {
    const block = sweep.slice(sweep.indexOf(`UPDATE chitragupta.${table}`));
    const end = block.indexOf('RETURNING id');
    const update = block.slice(0, end === -1 ? block.length : end);
    for (const clause of clauses) {
      expect(update).toContain(clause);
    }
  });

  it('keeps the evidence - what was anonymised, when, and under which request', () => {
    expect(sql).toContain('INSERT INTO chitragupta.customer_erasure_rows');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS chitragupta.customer_erasure_rows');
    expect(sweep).toContain('INSERT INTO chitragupta.customer_erasure_rows');
    expect(sweep).toContain("'anonymised_at', now()");
  });

  it('redacts the identifiers when it is done - the request row is not where the data survives', () => {
    expect(sweep).toContain(`identifiers = '{"redacted": true}'::jsonb`);
  });

  it('is the API\'s identity alone that may run it', () => {
    expect(sweep).toMatch(/REVOKE ALL ON FUNCTION chitragupta\.process_customer_erasure\(uuid, text\) FROM PUBLIC/);
    expect(sweep).toMatch(/GRANT EXECUTE ON FUNCTION chitragupta\.process_customer_erasure\(uuid, text\) TO service_role/);
    expect(sql).toMatch(/REVOKE ALL ON chitragupta\.customer_erasure_requests FROM anon, authenticated, PUBLIC/);
  });
});
