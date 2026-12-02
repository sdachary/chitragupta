// KAN-129: the compliance page called routes that were never registered, so
// it showed nothing. These pin the two list endpoints' contract: the shop's
// own rows only, the status filter the page sends, the invoice number an
// e-way bill borrows from its bill — and, the lesson of KAN-132, a failed
// query must be an error, not an empty list.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { listEinvoicesHandler, listEWaybillsHandler } from '../../../api/compliance/handlers/invoices.js';

const env = { SUPABASE_URL: 'https://pgrst.example', SUPABASE_SERVICE_ROLE_KEY: 'sk-test', SUPABASE_SCHEMA: 'chitragupta' };

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });
const errorJson = (code, message) => new Response(JSON.stringify({ code, message }), {
  status: 400,
  headers: { 'Content-Type': 'application/json' },
});

const ctx = (query = {}) => ({
  env,
  get: (key) => (key === 'organizationId' ? 'org-1' : undefined),
  req: { query: (key) => query[key] },
  json: (body, status) => ({ body, status }),
});

let urls;
let einvoices;
let ewaybills;
let invoices;
let fail;

beforeEach(() => {
  urls = [];
  einvoices = [{ id: 'ei-1', invoice_number: 'INV-001', irn: 'irn-1', status: 'generated' }];
  ewaybills = [{ id: 'ewb-1', transaction_id: 'txn-1', ewaybill_number: 'EWB-001', status: 'active' }];
  invoices = [{ invoice_number: 'INV-001', transaction_ids: ['txn-1'] }];
  fail = null;

  globalThis.fetch = jest.fn(async (input) => {
    const url = String(input);
    urls.push(url);
    if (fail) return errorJson(fail.code, fail.message);
    if (url.includes('/einvoices')) return json(einvoices);
    if (url.includes('/ewaybills')) return json(ewaybills);
    if (url.includes('/invoices')) return json(invoices);
    return json([]);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('compliance lists (KAN-129)', () => {
  it('lists the shop\'s e-invoices, scoped to the workspace', async () => {
    const res = await listEinvoicesHandler(ctx());

    expect(res.body.einvoices).toHaveLength(1);
    expect(res.body.einvoices[0].invoice_number).toBe('INV-001');
    expect(urls[0]).toContain('workspace_id=eq.org-1');
  });

  it('filters by status when the page asks for one', async () => {
    await listEinvoicesHandler(ctx({ status: 'cancelled' }));
    expect(urls[0]).toContain('status=eq.cancelled');
  });

  it('does not filter when the page asks for all', async () => {
    await listEinvoicesHandler(ctx({ status: 'all' }));
    expect(urls[0]).not.toContain('status=eq');
  });

  it('gives an e-way bill the invoice number of the bill it belongs to', async () => {
    const res = await listEWaybillsHandler(ctx());

    expect(res.body.ewaybills[0].invoice_number).toBe('INV-001');
  });

  it('leaves the invoice number empty when the bill has none', async () => {
    invoices = [];
    const res = await listEWaybillsHandler(ctx());

    expect(res.body.ewaybills[0].invoice_number).toBeNull();
  });

  it('reports a failed query instead of showing an empty list', async () => {
    fail = { code: '42501', message: 'permission denied for table einvoices' };
    const res = await listEinvoicesHandler(ctx());

    expect(res.status).toBe(500);
    expect(res.body.error.message).toContain('permission denied');
  });
});
