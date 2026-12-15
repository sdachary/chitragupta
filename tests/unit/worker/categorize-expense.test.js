// KAN-323: the category suggestion is advisory only. A high-confidence
// embedding answer wins; anything below the floor falls back to a workspace
// rule or an explicit unknown, never a silent wrong guess.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { categorizeDescription, ruleCategory, MIN_CATEGORY_CONFIDENCE } from '../../../api/expenses/categorize.js';
import { categorizeExpenseHandler } from '../../../api/expenses/handlers.js';
import { getApiDb } from '../../../api/utils/supabase.js';
import { EMBEDDING_DIMENSION } from '../../../lib/embeddings.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const vec = (first = 1) => Array.from({ length: EMBEDDING_DIMENSION }, (_, index) => index === 0 ? first : 0);
const json = (value) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const env = {
  SUPABASE_URL: 'https://pgrst.example',
  SUPABASE_SERVICE_ROLE_KEY: 'sk-test',
  SUPABASE_SCHEMA: 'chitragupta',
  EMBED_TUNNEL_URL: 'https://embed.example/api/embed',
};

let examples;
let services;

beforeEach(() => {
  examples = [{ category: 'Software', text: 'Figma subscription', embedding: vec(1) }];
  services = [{ id: 'svc-1', name: 'Software', is_active: true }];
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (url.includes('/api/embed')) {
      const first = String(body?.texts?.[0] || '').toLowerCase().includes('figma') ? 1 : 0;
      return json({ embeddings: [vec(first)], dimension: EMBEDDING_DIMENSION });
    }
    if (url.includes('/rest/v1/category_examples')) return json(examples);
    if (url.includes('/rest/v1/services')) return json(services);
    return json([]);
  });
});

afterEach(() => jest.restoreAllMocks());

const ctx = (body) => ({
  env,
  get: (key) => key === 'organizationId' ? ORG : key === 'user' ? { userId: 'user-1' } : undefined,
  req: { param: () => ORG, json: async () => body },
  json: (payload, status = 200) => ({ payload, status }),
});

describe('expense category suggestion (KAN-323)', () => {
  it('uses a documented confidence floor', () => {
    expect(MIN_CATEGORY_CONFIDENCE).toBe(0.55);
  });

  it('returns a unique workspace rule match, not an ambiguous one', () => {
    expect(ruleCategory('software subscription', services)).toBe('Software');
    expect(ruleCategory('Figma subscription', services)).toBeNull();
    expect(ruleCategory('office software figma', [...services, { id: 'svc-2', name: 'Office' }])).toBeNull();
  });

  it('accepts a high-confidence embedding answer', async () => {
    const result = await categorizeDescription(env, getApiDb(env), ORG, 'Figma subscription');
    expect(result).toEqual({ category: 'Software', confidence: 1, source: 'embedding' });
  });

  it('falls back to rules when the embedding confidence is low', async () => {
    const result = await categorizeDescription(env, getApiDb(env), ORG, 'software monthly charge');
    expect(result).toEqual({ category: 'Software', confidence: 0.5, source: 'rules' });
  });

  it('says unknown when neither path has an answer', async () => {
    const result = await categorizeDescription(env, getApiDb(env), ORG, 'mystery item');
    expect(result).toEqual({ category: null, confidence: 0, source: 'unknown' });
  });

  it('rejects an empty description at the route handler', async () => {
    const result = await categorizeExpenseHandler(ctx({ description: '  ' }));
    expect(result.status).toBe(400);
  });

  it('keeps the request answerable when every embedding backend is down', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    globalThis.fetch = jest.fn(async (input) => {
      const url = String(input);
      if (url.includes('/api/embed')) return new Response('down', { status: 500 });
      if (url.includes('/rest/v1/services')) return json(services);
      return json([]);
    });
    const result = await categorizeDescription(
      { EMBED_TUNNEL_URL: 'https://embed.example/api/embed' },
      getApiDb(env),
      ORG,
      'software monthly charge',
    );
    expect(result).toEqual({ category: 'Software', confidence: 0.5, source: 'rules' });
    expect(warn).toHaveBeenCalled();
  });

  it('returns the contract shape from the handler', async () => {
    const result = await categorizeExpenseHandler(ctx({ description: 'Figma subscription' }));
    expect(result.status).toBe(200);
    expect(Object.keys(result.payload).sort()).toEqual(['category', 'confidence', 'source']);
    expect(result.payload.source).toBe('embedding');
  });
});
