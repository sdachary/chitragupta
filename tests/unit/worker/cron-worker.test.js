// KAN-132: the background jobs had no runner. Cloudflare Pages projects
// cannot have Cron Triggers (wrangler rejects `[triggers] crons` in a Pages
// config), so the `scheduled()` export in public/_worker.js was never
// dispatched and the jobs had never run.
//
// These drive the cron Worker with a stubbed PostgREST and pin the two things
// that matter: the manual trigger needs the secret, and a run actually
// reaches the database.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import worker from '../../../workers/cron/index.js';

const env = {
  SUPABASE_URL: 'https://pgrst.example',
  SUPABASE_SERVICE_ROLE_KEY: 'sk-test',
  SUPABASE_SCHEMA: 'chitragupta',
  CRON_SECRET: 'cron-secret',
  RESEND_API_KEY: '',
};

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });

let requests;

beforeEach(() => {
  requests = [];
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, method: (init.method || 'GET').toUpperCase() });
    return json([]);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

// The tables the scheduled run touches.
const touched = () => requests.map((r) => r.url);

describe('chitragupta-cron Worker (KAN-132)', () => {
  it('answers a health check without touching the database', async () => {
    const res = await worker.fetch(new Request('https://cron.example/'), env);
    expect(res.status).toBe(200);
    expect(requests.length).toBe(0);
  });

  it('refuses the manual trigger without the cron secret', async () => {
    const res = await worker.fetch(new Request('https://cron.example/run'), env);
    expect(res.status).toBe(401);
    expect(requests.length).toBe(0);
  });

  it('refuses the manual trigger with the wrong cron secret', async () => {
    const res = await worker.fetch(
      new Request('https://cron.example/run', { headers: { 'X-Cron-Secret': 'wrong' } }),
      env,
    );
    expect(res.status).toBe(401);
    expect(requests.length).toBe(0);
  });

  it('runs every job when the manual trigger carries the secret', async () => {
    const res = await worker.fetch(
      new Request('https://cron.example/run', { headers: { 'X-Cron-Secret': 'cron-secret' } }),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });

    const urls = touched().join('\n');
    // Data-erasure requests, recurring transactions, partnership settlements,
    // scheduled reports and the session GC.
    expect(urls).toContain('deletion_requests');
    expect(urls).toContain('recurring_transactions');
    expect(urls).toContain('settlement_schedules');
    expect(urls).toContain('scheduled_reports');
    expect(urls).toContain('sessions');
  });

  it('runs the jobs on the cron schedule', async () => {
    const pending = [];
    const ctx = { waitUntil: (p) => pending.push(p) };
    await worker.scheduled({ cron: '0 2 * * *', scheduledTime: Date.now() }, env, ctx);
    expect(pending.length).toBe(1);
    await pending[0];
    expect(touched().join('\n')).toContain('deletion_requests');
  });

  it('does not run the jobs when the cron secret is not configured', async () => {
    const noSecret = { ...env, CRON_SECRET: undefined };
    const res = await worker.fetch(
      new Request('https://cron.example/run', { headers: { 'X-Cron-Secret': 'anything' } }),
      noSecret,
    );
    expect(res.status).toBe(401);
    expect(requests.length).toBe(0);
  });
});
