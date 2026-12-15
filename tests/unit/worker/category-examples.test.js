// KAN-322: category examples may only come from the workspace's own labelled
// expense rows. The embed client is tunnel-first with a free Workers AI
// fallback; no paid endpoint exists.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { exampleText, selectExamples, rankCategories, backfillCategoryExamples } from '../../../api/expenses/category-examples.js';
import { backfillCategoryExamplesHandler } from '../../../api/expenses/handlers.js';
import { EMBEDDING_DIMENSION } from '../../../lib/embeddings.js';
import { getApiDb } from '../../../api/utils/supabase.js';
import { Hono } from 'hono';
import { registerExpenseRoutes } from '../../../api/expenses/routes.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const SERVICE = '22222222-2222-4222-8222-222222222222';
const vec = (first = 1) => Array.from({ length: EMBEDDING_DIMENSION }, (_, index) => index === 0 ? first : 0);
const json = (value) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });

const services = [{ id: SERVICE, name: 'Software' }];
const transactions = [
  { id: 'txn-1', description: 'Figma subscription', service_id: SERVICE, deleted_at: null },
  { id: 'txn-2', description: 'Figma subscription', service_id: SERVICE, deleted_at: null },
  { id: 'txn-3', description: 'Adobe licence', service_id: SERVICE, deleted_at: null },
  { id: 'txn-4', description: 'Unlabelled', service_id: null, deleted_at: null },
  { id: 'txn-5', description: 'Deleted', service_id: SERVICE, deleted_at: '2026-12-01T00:00:00Z' },
];

const ctx = (body = {}, token = 'secret') => ({
  env: {
    SUPABASE_URL: 'https://pgrst.example',
    SUPABASE_SERVICE_ROLE_KEY: 'sk-test',
    SUPABASE_SCHEMA: 'chitragupta',
    EMBED_BACKFILL_TOKEN: 'secret',
    EMBED_TUNNEL_URL: 'https://embed.example/api/embed',
  },
  get: () => undefined,
  req: {
    param: () => ORG,
    header: (name) => name === 'X-Backfill-Token' ? token : undefined,
    json: async () => body,
  },
  json: (payload, status = 200) => ({ payload, status }),
});

let calls;

beforeEach(() => {
  calls = [];
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    if (url.includes('/api/embed')) return json({ embeddings: (body?.texts || []).map((_, i) => vec(1 - i * 0.1)), dimension: EMBEDDING_DIMENSION });
    if (url.includes('/rest/v1/services')) return json(services);
    if (url.includes('/rest/v1/transactions')) return json(transactions);
    if (url.includes('/rest/v1/category_examples')) return json([]);
    return json([]);
  });
});

afterEach(() => jest.restoreAllMocks());

describe('workspace-owned examples (KAN-322)', () => {
  it('uses the row description and falls back to the service name', () => {
    expect(exampleText({ description: '  Uber  ' }, 'Travel')).toBe('Uber');
    expect(exampleText({ description: '' }, 'Travel')).toBe('Travel');
  });

  it('deduplicates text and excludes unlabelled or deleted rows', () => {
    const rows = selectExamples(transactions, services);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.text)).toEqual(['Figma subscription', 'Adobe licence']);
    expect(rows.every((row) => row.category === 'Software')).toBe(true);
    expect(rows.every((row) => row.source_transaction_id)).toBe(true);
  });

  it('caps examples per category and overall', () => {
    const many = Array.from({ length: 30 }, (_, index) => ({
      id: `txn-${index}`, description: `Expense ${index}`, service_id: SERVICE, deleted_at: null,
    }));
    expect(selectExamples(many, services)).toHaveLength(8);
  });

  it('ranks categories deterministically from example vectors', () => {
    const examples = [
      { category: 'Software', embedding: vec(1) },
      { category: 'Travel', embedding: vec(0) },
    ];
    const ranked = rankCategories(vec(1), examples);
    expect(ranked[0].category).toBe('Software');
    expect(ranked[0].votes).toBe(1);
  });

  it('embeds through the tunnel and upserts workspace-scoped rows', async () => {
    const result = await backfillCategoryExamplesHandler(ctx());
    expect(result.status).toBe(200);
    expect(result.payload).toMatchObject({ ok: true, examples: 2, categories: 1, source: 'tunnel' });
    const tunnel = calls.find((call) => call.url.includes('/api/embed'));
    expect(tunnel.body.texts).toEqual(['Figma subscription', 'Adobe licence']);
    const upsert = calls.find((call) => call.url.includes('/rest/v1/category_examples'));
    expect(upsert.method).toBe('POST');
    expect(upsert.body[0]).toMatchObject({ workspace_id: ORG, category: 'Software', text: 'Figma subscription' });
    expect(upsert.body[0].embedding).toHaveLength(EMBEDDING_DIMENSION);
  });

  it('mounts the token-guarded backfill route', async () => {
    const app = new Hono();
    registerExpenseRoutes(app);
    const response = await app.request(
      `/api/v1/organizations/${ORG}/expenses/category-examples/backfill`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Backfill-Token': 'secret' },
        body: JSON.stringify({}),
      },
      ctx().env,
    );
    expect(response.status).toBe(200);
    expect((await response.json()).ok).toBe(true);
  });

  it('refuses a backfill without the token before any read', async () => {
    const result = await backfillCategoryExamplesHandler(ctx({}, null));
    expect(result.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('returns zero examples when the workspace has no labelled expenses', async () => {
    globalThis.fetch = jest.fn(async (input) => {
      const url = String(input);
      if (url.includes('/rest/v1/services')) return json(services);
      return json([]);
    });
    const result = await backfillCategoryExamples(
      getApiDb(ctx().env),
      ctx().env,
      ORG,
    );
    expect(result).toMatchObject({ examples: 0, categories: 0, source: 'none' });
  });
});
