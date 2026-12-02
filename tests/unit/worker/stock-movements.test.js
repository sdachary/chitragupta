// KAN-130: stock never moved. A bill did not decrement the shelf and a
// purchase did not increment it, so the dashboard's low-stock count and the
// reorder bell reported a level the sales never moved towards.
//
// These drive both paths with a stubbed PostgREST and pin the contract:
// a bill that names a stock item moves it (negatively), a free-text line
// moves nothing, the movement names the document it came from, a failed
// movement undoes the bill, and a purchase increments the item.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { createInvoiceHandler } from '../../../api/business/handlers/invoices.js';
import { createTransactionHandler } from '../../../api/business/handlers/transactions.js';

const env = { SUPABASE_URL: 'https://pgrst.example', SUPABASE_SERVICE_ROLE_KEY: 'sk-test', SUPABASE_SCHEMA: 'chitragupta' };

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });
const errorJson = (code, message) => new Response(JSON.stringify({ code, message }), {
  status: 400,
  headers: { 'Content-Type': 'application/json' },
});

const ctx = (body) => ({
  env,
  get: (key) => (key === 'organizationId' ? 'org-1' : key === 'user' ? { userId: 'user-1' } : undefined),
  req: { json: async () => body, header: () => null },
  json: (payload, status) => ({ body: payload, status }),
});

let requests;
let moveError;
let stockRows;

const bill = (items) => ({
  customer_name: 'Walk-in Customer',
  mode: 'Bill',
  items,
  subtotal: 100,
  tax_amount: 0,
  sgst_amount: 0,
  cgst_amount: 0,
  igst_amount: 0,
  grand_total: 100,
});

beforeEach(() => {
  requests = [];
  moveError = null;
  stockRows = [{ id: 'stock-1', item_name: 'Shirt' }];

  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ url, method, body });

    if (url.includes('/rpc/next_invoice_number')) return json('INV-001');
    if (url.includes('/rpc/apply_stock_movements')) {
      if (moveError) return errorJson('P0001', moveError);
      return json({ ok: true, applied: (body?.p_movements || []).length });
    }
    if (url.includes('/rest/v1/transactions') && method === 'POST') {
      return json({ id: 'txn-1', workspace_id: 'org-1', type: 'income', ...(body || {}) });
    }
    if (url.includes('/rest/v1/invoices') && method === 'POST') {
      return json({ id: 'inv-1', invoice_number: 'INV-001', ...(body || {}) });
    }
    if (url.includes('/rest/v1/stock')) return json(stockRows);
    if (url.includes('/rest/v1/workspace_gst_config')) return json([]);
    if (url.includes('/rest/v1/audit_logs') && method === 'POST') return json([]);
    return json([]);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

const movements = () => requests.filter((r) => r.url.includes('/rpc/apply_stock_movements'));
const deletes = () => requests.filter((r) => r.method === 'DELETE');

describe('a bill moves the shelf (KAN-130)', () => {
  it('decrements the stock item the line was picked from', async () => {
    await createInvoiceHandler(ctx(bill([
      { item_name: 'Shirt', quantity: 2, unit_price: 50, gst_rate: 0, total_price: 100, stock_id: '11111111-1111-4111-8111-111111111111' },
    ])));

    expect(movements().length).toBe(1);
    expect(movements()[0].body.p_movements[0]).toEqual({
      stock_id: '11111111-1111-4111-8111-111111111111',
      variant_id: null,
      batch_id: null,
      quantity_delta: -2,
      reason: 'sale',
      invoice_id: 'inv-1',
      transaction_id: 'txn-1',
      user_id: 'user-1',
    });
  });

  it('moves the variant and the lot with the item', async () => {
    await createInvoiceHandler(ctx(bill([
      {
        item_name: 'Shirt', quantity: 1, unit_price: 50, gst_rate: 0, total_price: 50,
        stock_id: '11111111-1111-4111-8111-111111111111',
        variant_id: '22222222-2222-4222-8222-222222222222',
        batch_id: '33333333-3333-4333-8333-333333333333',
      },
    ])));

    const m = movements()[0].body.p_movements[0];
    expect(m.variant_id).toBe('22222222-2222-4222-8222-222222222222');
    expect(m.batch_id).toBe('33333333-3333-4333-8333-333333333333');
  });

  it('moves nothing for a line that was typed free-text', async () => {
    await createInvoiceHandler(ctx(bill([
      { item_name: 'Loose tea', quantity: 1, unit_price: 100, gst_rate: 0, total_price: 100 },
    ])));

    expect(movements().length).toBe(0);
  });

  it('undoes the bill when the movement fails', async () => {
    moveError = 'stock item does not belong to workspace';
    const res = await createInvoiceHandler(ctx(bill([
      { item_name: 'Shirt', quantity: 2, unit_price: 50, gst_rate: 0, total_price: 100, stock_id: '11111111-1111-4111-8111-111111111111' },
    ])));

    expect(res.status).toBe(500);
    expect(res.body.error.message).toContain('Could not move the stock');
    // The bill is three rows that have to agree: none of them may stay behind.
    const deleted = deletes().map((d) => d.url);
    expect(deleted.some((u) => u.includes('/invoices'))).toBe(true);
    expect(deleted.some((u) => u.includes('/transactions'))).toBe(true);
  });
});

describe('a purchase moves the shelf (KAN-130)', () => {
  it('increments the stock item whose name it carries', async () => {
    await createTransactionHandler(ctx({
      type: 'expense',
      amount: 250,
      description: 'Purchase: Shirt ×5 @ ₹50',
      items: [{ item_name: 'Shirt', quantity: 5, purchase_price: 50 }],
    }));

    expect(movements().length).toBe(1);
    expect(movements()[0].body.p_movements[0]).toEqual({
      stock_id: 'stock-1',
      variant_id: null,
      batch_id: null,
      quantity_delta: 5,
      unit_cost_paise: 5000,
      reason: 'purchase',
      transaction_id: 'txn-1',
    });
  });

  it('moves nothing when the name matches two stock items', async () => {
    stockRows = [{ id: 'stock-1', item_name: 'Shirt' }, { id: 'stock-2', item_name: 'shirt' }];

    await createTransactionHandler(ctx({
      type: 'expense',
      amount: 50,
      items: [{ item_name: 'Shirt', quantity: 1, purchase_price: 50 }],
    }));

    expect(movements().length).toBe(0);
  });

  it('moves nothing for a purchase with no lines', async () => {
    await createTransactionHandler(ctx({ type: 'expense', amount: 50, description: 'Rent' }));

    expect(movements().length).toBe(0);
  });
});
