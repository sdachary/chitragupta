// KAN-171: the ledger gets a customer id.
//
// The erasure sweep (KAN-137) matches the ledger rows by **name**, and a name
// is not an identity: a shop with two customers called "Ramesh Kumar" had
// **both** anonymised, and the other Ramesh's name on their invoice went with
// it. The invoice must stay (GST Act s.36; Income-tax Act s.38(1)(a)), so the
// sweep replaces the name with the tombstone "Erased customer" - which means
// the wrong customer's invoice now says "Erased customer" too.
//
// The billing page already picked the customer from the parties list. It sent
// `selectedParty.name` and threw `selectedParty.id` away. This gate pins the
// id all the way through: the bill carries it, the sweep matches on it, and
// the ledger entry of another customer of the same name is left alone.
//
// These drive the routes with a stubbed PostgREST and read the migration,
// because a sweep that quietly stops matching by the id is the failure nobody
// notices: the customer asked, the shop said yes, and the other customer's
// name went with it.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInvoiceHandler } from '../../../api/business/handlers/invoices.js';
import { createTransactionHandler } from '../../../api/business/handlers/transactions.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

const migration = read('supabase/migrations/20261204006_customer_id.sql');
const billingPage = read('app/(authenticated)/billing/page.tsx');
const partyPage = read('app/(authenticated)/parties/[id]/party-detail.tsx');

const CUSTOMER_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_ID = '55555555-5555-4555-8555-555555555555';

const env = { SUPABASE_URL: 'https://pgrst.example', SUPABASE_SERVICE_ROLE_KEY: 'sk-test', SUPABASE_SCHEMA: 'chitragupta' };

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });

const acceptOf = (init) => {
  const headers = init.headers || {};
  if (typeof headers.get === 'function') return headers.get('Accept') || '';
  return headers.Accept || headers.accept || '';
};

const ctx = (body) => ({
  env,
  get: (key) => (key === 'organizationId' ? 'org-1' : key === 'user' ? { userId: 'user-1' } : undefined),
  req: { json: async () => body, header: () => null },
  json: (payload, status) => ({ body: payload, status }),
});

let requests;
let partyRows;

beforeEach(() => {
  requests = [];
  partyRows = [{ id: CUSTOMER_ID, type: 'customer' }];

  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ url, method, body });

    if (url.includes('/rpc/next_invoice_number')) return json('INV-001');
    if (url.includes('/rest/v1/parties')) {
      const found = partyRows.find((p) => url.includes(p.id)) || partyRows[0];
      return acceptOf(init).includes('vnd.pgrst.object')
        ? json(found || null)
        : json(found ? [found] : []);
    }
    if (url.includes('/rest/v1/transactions') && method === 'POST') {
      return json({ id: 'txn-1', workspace_id: 'org-1', type: 'income', ...(body || {}) });
    }
    if (url.includes('/rest/v1/invoices') && method === 'POST') {
      return json({ id: 'inv-1', invoice_number: 'INV-001', ...(body || {}) });
    }
    if (url.includes('/rest/v1/workspace_gst_config')) return json([]);
    if (url.includes('/rest/v1/audit_logs') && method === 'POST') return json([]);
    return json([]);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

const posts = (table) => requests.filter((r) => r.method === 'POST' && r.url.includes(`/rest/v1/${table}`));
const bill = (over = {}) => ({
  customer_name: 'Ramesh Kumar',
  mode: 'Bill',
  items: [{ item_name: 'Repair', quantity: 1, unit_price: 100, gst_rate: 0, total_price: 100 }],
  subtotal: 100,
  tax_amount: 0,
  sgst_amount: 0,
  cgst_amount: 0,
  igst_amount: 0,
  grand_total: 100,
  ...over,
});

describe('the ledger knows which customer a row is for (KAN-171)', () => {
  it('gives the bill and the ledger entry the customer id', async () => {
    await createInvoiceHandler(ctx(bill({ customer_id: CUSTOMER_ID })));

    expect(posts('transactions')[0].body.customer_id).toBe(CUSTOMER_ID);
    expect(posts('invoices')[0].body.customer_id).toBe(CUSTOMER_ID);
  });

  it('refuses a customer of another shop - the id comes from the browser', async () => {
    partyRows = [];
    const res = await createInvoiceHandler(ctx(bill({ customer_id: OTHER_ID })));

    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('not in this shop');
    expect(posts('transactions')).toHaveLength(0);
    expect(posts('invoices')).toHaveLength(0);
  });

  it('refuses a supplier: a supplier is not a customer', async () => {
    partyRows = [{ id: OTHER_ID, type: 'supplier' }];
    const res = await createInvoiceHandler(ctx(bill({ customer_id: OTHER_ID })));

    expect(res.status).toBe(400);
    expect(posts('invoices')).toHaveLength(0);
  });

  it('leaves a walk-in without a customer', async () => {
    await createInvoiceHandler(ctx(bill()));

    expect(posts('invoices')[0].body.customer_id).toBeNull();
    expect(posts('transactions')[0].body.customer_id).toBeNull();
  });

  it('carries the id on a plain ledger entry too', async () => {
    await createTransactionHandler(ctx({
      type: 'income',
      amount: 100,
      description: 'Repair',
      customer_name: 'Ramesh Kumar',
      customer_id: CUSTOMER_ID,
    }));

    expect(posts('transactions')[0].body.customer_id).toBe(CUSTOMER_ID);
  });
});

describe('the sweep matches the customer, not the name (KAN-171)', () => {
  it('gives the ledger a customer id that outlives the party', () => {
    // The invoice must stay (the law requires the shop to keep it), so
    // deleting the customer leaves the row with no customer to point at.
    expect(migration).toMatch(
      /ALTER TABLE chitragupta\.invoices\s+ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES chitragupta\.parties\(id\) ON DELETE SET NULL/,
    );
    expect(migration).toMatch(
      /ALTER TABLE chitragupta\.transactions\s+ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES chitragupta\.parties\(id\) ON DELETE SET NULL/,
    );
  });

  it('matches a row by its customer id', () => {
    expect(migration).toContain('customer_id = ANY(v_customer_ids)');
    expect(migration).toContain('v_customer_ids := chitragupta.customer_erasure_customer_ids(');
  });

  it('falls back to the name only for the rows that predate the id - and counts them apart', () => {
    expect(migration).toContain('customer_id IS NULL');
    expect(migration).toContain("'invoices_exact', v_exact");
    expect(migration).toContain("'invoices_by_name', v_count - v_exact");
    expect(migration).toContain("'transactions_by_name', v_count - v_exact");
  });

  it('resolves the customer from the anchor, and never from a name alone', () => {
    const helper = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION chitragupta.customer_erasure_customer_ids'));
    // The first anchor that resolves wins: resolving two anchors that
    // disagree would erase two people.
    expect(helper).toContain('p.phone = ANY(p_phones) OR p.gstin = ANY(p_gstins) OR p.pan = ANY(p_pans)');
    // A name counts only when the shop has exactly one customer with it.
    expect(helper).toContain('AND 1 = (SELECT count(*) FROM chitragupta.parties p2');
  });

  it('backs a row up only where the name is unique in the shop - it never guesses', () => {
    expect(migration).toContain('UPDATE chitragupta.invoices i');
    expect(migration).toContain('UPDATE chitragupta.transactions t');
    expect(migration).toContain("AND lower(btrim(i.customer_name)) = lower(btrim(p.name))");
  });

  it('mails the verification link to the address the shop holds for THAT customer', () => {
    // With two customers of one name, the old lookup could pick the other
    // one's invoice - and the link would let the wrong person confirm it.
    expect(migration).toContain('i.customer_id = ANY(v_customer_ids)');
    expect(migration).toContain("'party_ids'");
  });

  it('is the API\'s identity alone that may resolve the customer', () => {
    expect(migration).toMatch(
      /REVOKE ALL ON FUNCTION chitragupta\.customer_erasure_customer_ids\(uuid, text\[\], text\[\], text\[\], text\[\], text\[\]\) FROM PUBLIC/,
    );
    expect(migration).toMatch(
      /GRANT EXECUTE ON FUNCTION chitragupta\.customer_erasure_customer_ids\(uuid, text\[\], text\[\], text\[\], text\[\], text\[\]\) TO service_role/,
    );
  });
});

describe('the browser keeps the id (KAN-171)', () => {
  it('the billing page sends the customer it picked', () => {
    expect(billingPage).toContain('customer_id: selectedParty?.id || null');
  });

  it('the party page links its ledger by the id, not by the name', () => {
    expect(partyPage).toContain('t.customer_id === partyData.id');
  });
});
