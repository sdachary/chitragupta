// KAN-324: one free embedding interface. The fine-tuned oradev tunnel is
// tried first and Workers AI answers only when the tunnel fails. No paid
// endpoint is present, and a missing backend is an error, not a silent guess.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { embedTexts, EMBEDDING_DIMENSION } from '../../../lib/embeddings.js';

const vec = () => Array.from({ length: EMBEDDING_DIMENSION }, (_, index) => index === 0 ? 1 : 0);
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

let warn;

beforeEach(() => {
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('free embedding adapter (KAN-324)', () => {
  it('uses the tunnel first and never calls Workers AI when it works', async () => {
    globalThis.fetch = jest.fn(async () => json({ embeddings: [vec()], dimension: EMBEDDING_DIMENSION }));
    const ai = { run: jest.fn(async () => ({ data: [vec()] })) };

    const result = await embedTexts(
      { EMBED_TUNNEL_URL: 'https://embed.example/api/embed', AI: ai },
      ['Figma subscription'],
    );

    expect(result.source).toBe('tunnel');
    expect(result.model).toBe('finance-embeddings-v1');
    expect(ai.run).not.toHaveBeenCalled();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('falls back to Workers AI when the tunnel returns an error', async () => {
    globalThis.fetch = jest.fn(async () => json({ error: 'down' }, 500));
    const ai = { run: jest.fn(async () => ({ data: [vec()] })) };

    const result = await embedTexts(
      { EMBED_TUNNEL_URL: 'https://embed.example/api/embed', AI: ai },
      ['Figma subscription'],
    );

    expect(result.source).toBe('workers-ai');
    expect(result.model).toBe('@cf/baai/bge-small-en-v1.5');
    expect(ai.run).toHaveBeenCalledTimes(1);
    const event = JSON.parse(warn.mock.calls[0][0]);
    expect(event).toMatchObject({ event: 'embed_fallback', reason: 'tunnel_http_500' });
  });

  it('falls back when the tunnel violates the 384-d contract', async () => {
    globalThis.fetch = jest.fn(async () => json({ embeddings: [[1, 0, 0]], dimension: 3 }));
    const ai = { run: jest.fn(async () => ({ result: [vec()] })) };

    const result = await embedTexts(
      { EMBED_TUNNEL_URL: 'https://embed.example/api/embed', AI: ai },
      ['Figma subscription'],
    );

    expect(result.source).toBe('workers-ai');
    expect(JSON.parse(warn.mock.calls[0][0]).reason).toBe('tunnel_contract');
  });

  it('fails closed when neither free backend is configured', async () => {
    globalThis.fetch = jest.fn();
    await expect(embedTexts({}, ['Figma subscription'])).rejects.toThrow(/no embed backend/);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('contains no paid embedding or vector API endpoint', () => {
    const source = readFileSync(new URL('../../../lib/embeddings.js', import.meta.url), 'utf8');
    expect(source).not.toMatch(/api\.openai|api\.anthropic|api\.cohere|replicate\.com|pinecone\.io|weaviate|generativelanguage/i);
    expect(source).toContain('@cf/baai/bge-small-en-v1.5');
  });
});
