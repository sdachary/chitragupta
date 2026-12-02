// KAN-130: the shelf moves, so the surfaces that count low stock must agree.
//
// The dashboard's query used to filter `quantity > 0`, which dropped the
// items a sale had emptied — the ones that most need a reorder. The bell and
// the Stock page count them (they run lib/low-stock.ts over the whole list),
// so the dashboard disagreed with the other two precisely when stock moved.
//
// This pins the agreement: an item at zero is low stock, the query asks for
// every item of the shop, and the count is the shared helper's.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { getDashboardHandler } from '../../../api/business/handlers/dashboard.js';

const env = { SUPABASE_URL: 'https://pgrst.example', SUPABASE_SERVICE_ROLE_KEY: 'sk-test', SUPABASE_SCHEMA: 'chitragupta' };

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });

const ctx = () => ({
  env,
  get: (key) => (key === 'organizationId' ? 'org-1' : undefined),
  req: { query: () => undefined, header: () => null },
  json: (body, status) => ({ body, status }),
});

let urls;
let stock;

beforeEach(() => {
  urls = [];
  stock = [
    { quantity: 0, min_stock_level: 5 },     // sold out — the one that matters
    { quantity: 3, min_stock_level: 5 },     // below its level
    { quantity: 40, min_stock_level: 5 },    // fine
  ];

  globalThis.fetch = jest.fn(async (input) => {
    const url = String(input);
    urls.push(url);
    if (url.includes('/rest/v1/transactions')) return json([]);
    if (url.includes('/rest/v1/stock')) return json(stock);
    if (url.includes('/rest/v1/parties')) return json([]);
    if (url.includes('/rest/v1/services')) return json([]);
    return json([]);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('the dashboard counts the low stock the bell counts (KAN-130)', () => {
  it('counts an item that a sale emptied', async () => {
    const res = await getDashboardHandler(ctx());

    expect(res.body.totals.low_stock).toBe(2);
  });

  it('asks for every item of the shop, not only the ones with stock left', async () => {
    await getDashboardHandler(ctx());

    const stockQuery = urls.find((u) => u.includes('/rest/v1/stock'));
    expect(stockQuery).toBeDefined();
    expect(stockQuery).toContain('workspace_id=eq.org-1');
    expect(stockQuery).not.toContain('quantity=gt.');
  });

  it('counts nothing when the shop has no stock', async () => {
    stock = [];

    const res = await getDashboardHandler(ctx());

    expect(res.body.totals.low_stock).toBe(0);
  });
});
