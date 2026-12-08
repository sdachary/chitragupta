// KAN-328: the Pages project and the separate chitragupta-cron Worker were
// folded into one Worker. The manual cron trigger moved from the old
// chitragupta-cron Worker to the consolidated entry point, so the secret
// guard has to hold there too — otherwise anybody could force the erasure
// and settlement jobs to run.
//
// These drive public/_worker.js itself with a stubbed PostgREST.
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

describe('consolidated Worker manual cron trigger (KAN-328)', () => {
  it('refuses the trigger without the cron secret', async () => {
    const res = await run();
    expect(res.status).toBe(401);
    expect(requests.length).toBe(0);
  });

  it('refuses the trigger with the wrong cron secret', async () => {
    const res = await run({ 'X-Cron-Secret': 'wrong' });
    expect(res.status).toBe(401);
    expect(requests.length).toBe(0);
  });

  it('refuses the trigger when no cron secret is configured', async () => {
    const res = await worker.fetch(
      new Request('https://app.example/run', { headers: { 'X-Cron-Secret': 'anything' } }),
      { ...env, CRON_SECRET: undefined },
    );
    expect(res.status).toBe(401);
    expect(requests.length).toBe(0);
  });

  it('runs every job when the trigger carries the secret', async () => {
    const res = await run({ 'X-Cron-Secret': 'cron-secret' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });

    const urls = requests.map((r) => r.url).join('\n');
    expect(urls).toContain('deletion_requests');
    expect(urls).toContain('recurring_transactions');
    expect(urls).toContain('settlement_schedules');
    expect(urls).toContain('scheduled_reports');
    expect(urls).toContain('sessions');
  });

  it('serves the site from the assets binding, not from the API', async () => {
    const res = await worker.fetch(new Request('https://app.example/dashboard'), env);
    expect(res.status).toBe(200);
    expect(env.ASSETS.fetch).toHaveBeenCalled();
  });
});
