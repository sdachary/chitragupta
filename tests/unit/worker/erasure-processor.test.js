// KAN-135: the erasure processor had two defects — it deleted every
// transaction of every workspace the user merely belonged to (a silent
// partner asking for erasure would have wiped the shop's books), and it left
// the account and most business records behind.
//
// The erasure now lives in the database (`chitragupta.process_deletion_request`)
// so it is one transaction, and the scope rule is the data's rule: the
// person's own rows everywhere, and the business data of the shops they OWN.
//
// These drive the processor with a stubbed PostgREST and pin the contract:
// it calls the function (it deletes no rows itself), a failed call leaves the
// request retryable, and a query error is not mistaken for "nothing to do".
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { processDeletionRequests, purgeExpiredRetentions } from '../../../api/worker/scheduled-deletions.js';

const env = { SUPABASE_URL: 'https://pgrst.example', SUPABASE_SERVICE_ROLE_KEY: 'sk-test', SUPABASE_SCHEMA: 'chitragupta' };

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });
// PostgREST answers an error with a 4xx and an error body; postgrest-js only
// reads the body as an error when the status is not ok.
const errorJson = (code, message) => new Response(JSON.stringify({ code, message }), {
  status: 400,
  headers: { 'Content-Type': 'application/json' },
});

let requests;
let dueRequests;
let rpcResult;
let rpcError;

beforeEach(() => {
  requests = [];
  dueRequests = [
    { id: 'req-1', user_id: 'user-1', status: 'pending' },
    { id: 'req-2', user_id: 'user-2', status: 'exported' },
  ];
  rpcResult = { ok: true, user: 'user-1', workspaces: [] };
  rpcError = null;

  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ url, method, body });

    if (url.includes('/rpc/process_deletion_request')) {
      if (rpcError) return errorJson('P0001', rpcError);
      return json(rpcResult);
    }
    if (url.includes('/deletion_requests') && method === 'GET') return json(dueRequests);
    if (url.includes('/deletion_requests') && method === 'PATCH') return json([]);
    return json([]);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

const rpcCalls = () => requests.filter((r) => r.url.includes('/rpc/process_deletion_request'));
const deletes = () => requests.filter((r) => r.method === 'DELETE');

describe('deletion request processor (KAN-135)', () => {
  it('calls the database function for every due request', async () => {
    await processDeletionRequests(env);
    expect(rpcCalls().length).toBe(2);
    expect(rpcCalls()[0].body).toEqual({ p_request_id: 'req-1' });
    expect(rpcCalls()[1].body).toEqual({ p_request_id: 'req-2' });
  });

  it('deletes no rows itself — the function owns the erasure', async () => {
    await processDeletionRequests(env);
    expect(deletes().length).toBe(0);
  });

  it('marks a request failed when the function errors, and keeps it retryable', async () => {
    rpcError = 'boom';
    await processDeletionRequests(env);

    const updates = requests.filter((r) => r.method === 'PATCH' && r.url.includes('/deletion_requests'));
    expect(updates.length).toBe(2);
    expect(updates[0].body.status).toBe('failed');
    expect(updates[0].body.metadata.last_error).toBe('boom');
    // The function rolled back, so the request is still due and is retried.
    expect(dueRequests.map((r) => r.status)).toEqual(['pending', 'exported']);
  });

  it('does not treat a query error as "nothing to do"', async () => {
    globalThis.fetch = jest.fn(async (input) => {
      const url = String(input);
      if (url.includes('/deletion_requests')) {
        return errorJson('42501', 'permission denied for table deletion_requests');
      }
      return json([]);
    });
    const errors = [];
    const spy = jest.spyOn(console, 'error').mockImplementation((...a) => errors.push(a.join(' ')));
    await processDeletionRequests(env);
    spy.mockRestore();

    expect(rpcCalls().length).toBe(0);
    expect(errors.join(' ')).toContain('permission denied');
  });
});

// The erasure keeps a shop's books because the law requires a business to
// keep them (GST Act s.36, Income-tax Act s.38(1)(a) — 8 years). It cannot
// keep them forever: the daily cron purges what the law no longer requires.
describe('retention purge (KAN-135)', () => {
  it('calls the purge function, which owns the deletion', async () => {
    await purgeExpiredRetentions(env);

    const calls = requests.filter((r) => r.url.includes('/rpc/purge_expired_retentions'));
    expect(calls.length).toBe(1);
    expect(deletes().length).toBe(0);
  });

  it('logs a failed purge instead of swallowing it', async () => {
    globalThis.fetch = jest.fn(async () => errorJson('42501', 'permission denied for function purge_expired_retentions'));

    const errors = [];
    const spy = jest.spyOn(console, 'error').mockImplementation((...a) => errors.push(a.join(' ')));
    await purgeExpiredRetentions(env);
    spy.mockRestore();

    expect(errors.join(' ')).toContain('permission denied');
  });
});
