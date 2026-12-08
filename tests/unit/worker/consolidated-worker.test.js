// KAN-328: the Pages project and the separate chitragupta-cron Worker were
// folded into one Worker. The background jobs (DPDP erasure, retention purge,
// recurring transactions, settlements, scheduled reports, session GC) now run
// from public/_worker.js — the same entry point that serves the site and the
// API — so there is one Worker to deploy and one place where the cron
// contract is pinned.
//
// These drive that entry point with a stubbed PostgREST.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import worker from '../../../public/_worker.js';

const env = {
  SUPABASE_URL: 'https://pgrst.example',
  SUPABASE_ANON_KEY: 'anon-test',
  SUPABASE_SERVICE_ROLE_KEY: 'sk-test',
  SUPABASE_SCHEMA: 'chitragupta',
  ENVIRONMENT: 'production',
  NEXT_PUBLIC_APP_NAME: 'chitragupta',
  NEXT_PUBLIC_CHITRAGUPTA_API_URL: 'https://app.example',
  NEXT_PUBLIC_SUPABASE_URL: 'https://app.example',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-test',
  CRON_SECRET: 'cron-secret',
  RESEND_API_KEY: '',
  ASSETS: { fetch: jest.fn(async () => new Response('asset', { status: 200 })) },
};

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });

let requests;

beforeEach(() => {
  requests = [];
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    requests.push({ url: String(input), method: (init.method || 'GET').toUpperCase() });
    return json([]);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

const run = (headers = {}) => worker.fetch(new Request('https://app.example/run', { headers }), env);
const touched = () => requests.map((r) => r.url).join('\n');

describe('the consolidated Worker (KAN-328)', () => {
  it('refuses the manual trigger without the cron secret', async () => {
    const res = await run();
    expect(res.status).toBe(401);
    expect(requests.length).toBe(0);
  });

  it('refuses the manual trigger with the wrong cron secret', async () => {
    const res = await run({ 'X-Cron-Secret': 'wrong' });
    expect(res.status).toBe(401);
    expect(requests.length).toBe(0);
  });

  it('refuses the manual trigger when no cron secret is configured', async () => {
    const res = await worker.fetch(
      new Request('https://app.example/run', { headers: { 'X-Cron-Secret': 'anything' } }),
      { ...env, CRON_SECRET: undefined },
    );
    expect(res.status).toBe(401);
    expect(requests.length).toBe(0);
  });

  it('runs every job when the manual trigger carries the secret', async () => {
    const res = await run({ 'X-Cron-Secret': 'cron-secret' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });

    // Data-erasure requests, recurring transactions, partnership settlements,
    // scheduled reports and the session GC.
    expect(touched()).toContain('deletion_requests');
    expect(touched()).toContain('recurring_transactions');
    expect(touched()).toContain('settlement_schedules');
    expect(touched()).toContain('scheduled_reports');
    expect(touched()).toContain('sessions');
  });

  it('runs the jobs on the cron schedule', async () => {
    await worker.scheduled({ cron: '0 2 * * *', scheduledTime: Date.now() }, env);
    expect(touched()).toContain('deletion_requests');
  });

  it('serves the site from the assets binding, not from the API', async () => {
    const res = await worker.fetch(new Request('https://app.example/dashboard'), env);
    expect(res.status).toBe(200);
    expect(env.ASSETS.fetch).toHaveBeenCalled();
  });
});
