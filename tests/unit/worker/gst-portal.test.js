// KAN-131: the GST portal round trip.
//
// The e-invoice request record already existed and is correct; what was
// missing was the round trip. These pin the rules that matter:
//
//   * the number comes from the portal, never from us — an e-invoice without
//     an IRN and an e-way bill without a number say so;
//   * a failure never looks like a success: the IRN stays empty, the reason
//     sits on the row, and the row stays retryable;
//   * the request row is created once per invoice, so a retry updates it
//     instead of leaving a second 'requested' row that never resolves;
//   * cancelling an IRN needs the portal: until the portal has cancelled it,
//     the IRN is still live, so the API refuses to mark it cancelled alone.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import {
  PortalError,
  cancelEInvoice,
  portalConnected,
  registerProvider,
  requestEInvoice,
  requestEWaybill,
} from '../../../api/compliance/gst-portal.js';
import {
  createEInvoiceHandler,
  createEWaybillHandler,
  cancelEInvoiceHandler,
} from '../../../api/business/handlers/transactions.js';

const env = { SUPABASE_URL: 'https://pgrst.example', SUPABASE_SERVICE_ROLE_KEY: 'sk-test', SUPABASE_SCHEMA: 'chitragupta' };

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });
const errorJson = (code, message) => new Response(JSON.stringify({ code, message }), {
  status: 400,
  headers: { 'Content-Type': 'application/json' },
});

const ctx = (body = {}, params = {}, handlerEnv = env) => ({
  env: handlerEnv,
  get: (key) => (key === 'organizationId' ? 'org-1' : key === 'user' ? { userId: 'user-1' } : undefined),
  req: { json: async () => body, param: (k) => params[k], header: () => null },
  json: (payload, status) => ({ body: payload, status }),
});

let requests;
let rows;
let portal;
let invoiceLookupFails;

beforeEach(() => {
  requests = [];
  invoiceLookupFails = null;
  rows = {
    transactions: [{ id: 'txn-1', workspace_id: 'org-1', type: 'income', amount: 500, customer_name: 'Acme Ltd', irn: null }],
    invoices: [{ id: 'inv-1', invoice_number: 'BPR-2026-000001', invoice_date: '2026-12-03', customer_name: 'Acme Ltd', items: [], total: 500 }],
    einvoices: [],
    ewaybills: [],
  };
  portal = {
    requestEInvoice: jest.fn(async () => ({
      irn: 'a'.repeat(64),
      ack_no: '12345678901234',
      ack_date: '2026-12-03T10:00:00Z',
      signed_qr_code: 'qr-payload',
      provider: 'fake',
    })),
    cancelEInvoice: jest.fn(async () => ({ irn: 'a'.repeat(64), cancel_date: '2026-12-03T11:00:00Z', provider: 'fake' })),
    requestEWaybill: jest.fn(async () => ({
      ewaybill_number: '121000012345',
      valid_from: '2026-12-03T10:00:00Z',
      valid_until: '2026-12-10T10:00:00Z',
      provider: 'fake',
    })),
  };

  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    const accept = new Headers(init.headers || {}).get('Accept') || '';
    // PostgREST answers a .single() with the object itself and a list query
    // with an array; the stub has to do the same or the handler reads the
    // wrong shape.
    const wantsOne = accept.includes('vnd.pgrst.object');
    requests.push({ url, method, body });

    if (url.includes('/rest/v1/transactions') && method === 'POST') return json(rows.transactions[0]);
    if (url.includes('/rest/v1/transactions') && method === 'PATCH') {
      rows.transactions[0] = { ...rows.transactions[0], ...body };
      return json(rows.transactions[0]);
    }
    if (url.includes('/rest/v1/transactions')) return json(rows.transactions[0]);
    if (url.includes('/rest/v1/invoices')) {
      if (invoiceLookupFails) return errorJson('PGRST204', invoiceLookupFails);
      return json(rows.invoices);
    }
    // The shop's GST config: the seller GSTIN the bill is filed under.
    if (url.includes('/rest/v1/workspace_gst_config')) {
      return json([{ gstin: '29ABCDE1234F1Z5', business_name: 'Acme Ltd', address: 'Street 1', state_code: '29' }]);
    }
    // The shop has no stored credential of its own here: the deployment's own
    // credential is used, and only for its own GSTIN (KAN-148).
    if (url.includes('/rest/v1/workspace_gst_credentials')) {
      return json(wantsOne ? null : []);
    }
    if (url.includes('/rest/v1/einvoices') && method === 'POST') {
      const row = { id: 'ei-1', status: 'requested', attempts: 1, ...body };
      rows.einvoices.push(row);
      return json(row);
    }
    if (url.includes('/rest/v1/einvoices') && method === 'PATCH') {
      rows.einvoices[0] = { ...rows.einvoices[0], ...body };
      return json(rows.einvoices[0]);
    }
    if (url.includes('/rest/v1/einvoices')) {
      const found = rows.einvoices[0] || null;
      return json(wantsOne ? found : (found ? [found] : []));
    }
    if (url.includes('/rest/v1/ewaybills') && method === 'POST') {
      const row = { id: 'ewb-1', status: 'requested', attempts: 1, ...body };
      rows.ewaybills.push(row);
      return json(row);
    }
    if (url.includes('/rest/v1/ewaybills') && method === 'PATCH') {
      rows.ewaybills[0] = { ...rows.ewaybills[0], ...body };
      return json(rows.ewaybills[0]);
    }
    if (url.includes('/rest/v1/ewaybills')) {
      const found = rows.ewaybills[0] || null;
      return json(wantsOne ? found : (found ? [found] : []));
    }
    if (url.includes('/rest/v1/audit_logs') && method === 'POST') return json([]);
    return json([]);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

// The deployment's own credential, for the deployment's own GSTIN (KAN-148).
const withPortal = (extra = {}) => ({ ...env, GST_PORTAL_PROVIDER: 'fake', GST_PORTAL_GSTIN: '29ABCDE1234F1Z5', ...extra });

describe('the portal seam (KAN-131)', () => {
  it('says there is no portal when none is configured', () => {
    expect(portalConnected(env)).toBe(false);
  });

  it('finds the configured provider', () => {
    registerProvider('fake', portal);
    expect(portalConnected(withPortal())).toBe(true);
  });

  it('refuses to invent an answer when no portal is configured', async () => {
    await expect(requestEInvoice(env, {})).rejects.toThrow('The GST portal is not connected.');
    await expect(requestEWaybill(env, {})).rejects.toThrow('The GST portal is not connected.');
    await expect(cancelEInvoice(env, {})).rejects.toThrow('The GST portal is not connected.');
  });
});

describe('asking for an IRN (KAN-131)', () => {
  it('records the request and issues no IRN when the portal is not connected', async () => {
    const res = await createEInvoiceHandler(ctx({ buyer_name: 'Acme Ltd' }, { txn_id: 'txn-1' }));

    expect(res.status).toBe(201);
    expect(res.body.portal_connected).toBe(false);
    expect(res.body.irn).toBeNull();
    expect(res.body.status).toBe('requested');
  });

  it('carries the bill\'s own number, not an invented one', async () => {
    const res = await createEInvoiceHandler(ctx({}, { txn_id: 'txn-1' }));

    expect(res.body.invoice_number).toBe('BPR-2026-000001');
    expect(res.body.invoice_number).not.toMatch(/^INV-\d+$/);
  });

  it('reports a failed lookup instead of pretending the invoice has no number', async () => {
    // The lookup names columns the table may not have. A failed query must be
    // an error, not a silent null that reads as "this invoice has no number"
    // (the lesson of KAN-132).
    invoiceLookupFails = "Could not find the 'invoice_date' column of 'invoices' in the schema cache";

    const res = await createEInvoiceHandler(ctx({}, { txn_id: 'txn-1' }));

    expect(res.status).toBe(500);
    expect(res.body.error.message).toContain('invoice_date');
  });

  it('stores the IRN, the ack and the QR, and puts the IRN on the ledger row', async () => {
    registerProvider('fake', portal);
    const res = await createEInvoiceHandler(ctx({}, { txn_id: 'txn-1' }, withPortal()));

    expect(res.body.irn).toBe('a'.repeat(64));
    expect(res.body.ack_no).toBe('12345678901234');
    expect(res.body.signed_qr_code).toBe('qr-payload');
    expect(res.body.status).toBe('generated');
    // The dashboard counts the invoices still waiting for an IRN by reading
    // transactions.irn, so it has to be set here.
    expect(rows.transactions[0].irn).toBe('a'.repeat(64));
  });

  it('never lets a portal error look like a success', async () => {
    registerProvider('fake', {
      ...portal,
      requestEInvoice: jest.fn(async () => { throw new PortalError('GSTIN is not registered', { code: 'GST_ERROR', retryable: false }); }),
    });

    const res = await createEInvoiceHandler(ctx({}, { txn_id: 'txn-1' }, withPortal()));

    expect(res.status).toBe(502);
    expect(res.body.error.message).toContain('GSTIN is not registered');
    // The IRN is still empty and the row says why.
    expect(rows.einvoices[0].irn).toBeNull();
    expect(rows.einvoices[0].status).toBe('failed');
    expect(rows.einvoices[0].last_error).toContain('GSTIN is not registered');
    expect(rows.transactions[0].irn).toBeNull();
  });

  it('reuses the request row on a retry, so no second row is left behind', async () => {
    // The first attempt had no portal, so the request stayed 'requested'.
    await createEInvoiceHandler(ctx({}, { txn_id: 'txn-1' }));
    expect(rows.einvoices.length).toBe(1);

    registerProvider('fake', portal);
    const res = await createEInvoiceHandler(ctx({}, { txn_id: 'txn-1' }, withPortal()));

    expect(rows.einvoices.length).toBe(1);
    expect(rows.einvoices[0].attempts).toBe(2);
    expect(res.body.irn).toBe('a'.repeat(64));
  });

  it('does not ask again for an invoice that already has an IRN', async () => {
    registerProvider('fake', portal);
    await createEInvoiceHandler(ctx({}, { txn_id: 'txn-1' }, withPortal()));
    portal.requestEInvoice.mockClear();

    const res = await createEInvoiceHandler(ctx({}, { txn_id: 'txn-1' }, withPortal()));

    // An invoice has one IRN. Asking for a second one is not a thing.
    expect(portal.requestEInvoice).not.toHaveBeenCalled();
    expect(res.body.irn).toBe('a'.repeat(64));
    expect(rows.einvoices.length).toBe(1);
  });
});

describe('cancelling an IRN (KAN-131)', () => {
  it('refuses to cancel it on its own when the portal is not connected', async () => {
    registerProvider('fake', portal);
    await createEInvoiceHandler(ctx({}, { txn_id: 'txn-1' }, withPortal()));
    const einvoiceId = rows.einvoices[0].id;

    const res = await cancelEInvoiceHandler(ctx({ reason: 'Wrong address' }, { id: einvoiceId }, env));

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('PORTAL_NOT_CONNECTED');
    // The IRN is still live, so the row must not say it is cancelled.
    expect(rows.einvoices[0].status).toBe('generated');
  });

  it('cancels it on the portal and only then marks it cancelled', async () => {
    registerProvider('fake', portal);
    await createEInvoiceHandler(ctx({}, { txn_id: 'txn-1' }, withPortal()));
    const einvoiceId = rows.einvoices[0].id;

    const res = await cancelEInvoiceHandler(ctx({ reason: 'Wrong address' }, { id: einvoiceId }, withPortal()));

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('cancelled');
    expect(portal.cancelEInvoice).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ irn: 'a'.repeat(64), reason: 'Wrong address' }),
    );
  });
});

describe('asking for an e-way bill (KAN-131)', () => {
  it('records the request and issues no number when the portal is not connected', async () => {
    const res = await createEWaybillHandler(ctx({ distance_km: 120 }, { txn_id: 'txn-1' }));

    expect(res.status).toBe(201);
    expect(res.body.portal_connected).toBe(false);
    expect(res.body.ewaybill_number).toBeNull();
    expect(res.body.status).toBe('requested');
  });

  it('stores the number and the validity the portal gave', async () => {
    registerProvider('fake', portal);
    const res = await createEWaybillHandler(ctx({ distance_km: 120 }, { txn_id: 'txn-1' }, withPortal()));

    expect(res.body.ewaybill_number).toBe('121000012345');
    expect(res.body.valid_until).toBe('2026-12-10T10:00:00Z');
    expect(res.body.status).toBe('generated');
  });

  it('never lets a portal error look like a success', async () => {
    registerProvider('fake', {
      ...portal,
      requestEWaybill: jest.fn(async () => { throw new PortalError('Vehicle number is invalid', { retryable: false }); }),
    });

    const res = await createEWaybillHandler(ctx({ distance_km: 120 }, { txn_id: 'txn-1' }, withPortal()));

    expect(res.status).toBe(502);
    expect(rows.ewaybills[0].ewaybill_number).toBeNull();
    expect(rows.ewaybills[0].status).toBe('failed');
  });
});
