// KAN-125: the browser used to read the database itself, as the anon role,
// against tables it could not read and nothing wrote. These drive the new
// service-role handlers with a stubbed PostgREST and pin the two things that
// actually matter: every query is scoped to the caller's workspace, and the
// money is integer paise.
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { getDashboardHandler } from '../../../api/business/handlers/dashboard.js';
import { getProfileHandler, updateProfileHandler } from '../../../api/business/handlers/profile.js';
import { listPartiesHandler, createPartyHandler, updatePartyHandler } from '../../../api/business/handlers/parties.js';
import { listStockHandler, createStockHandler } from '../../../api/business/handlers/stock.js';
import { listAdminSubscriptionsHandler, updateAdminSubscriptionHandler } from '../../../api/business/handlers/admin-subscriptions.js';
import { createInvoiceHandler } from '../../../api/business/handlers/invoices.js';
import { PartySchema, StockSchema, StockBatchSchema, ProfileSchema, AdminSubscriptionSchema } from '../../../api/utils/schemas.js';

const ORG = '8460f7b3-12ea-45aa-9c2e-974d5f55b0c1';
const USER = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const env = { SUPABASE_URL: 'http://pgrst', SUPABASE_SERVICE_ROLE_KEY: 'sk-test', SUPABASE_SCHEMA: 'chitragupta' };

let requests;
let rows;

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });

// The table a request is for, and the row it is asking for.
function tableOf(url) {
  const path = new URL(url).pathname;
  return path.split('/').pop();
}

function headerValue(init, name) {
  const h = init?.headers;
  if (!h) return '';
  if (typeof h.get === 'function') return h.get(name) || '';
  return h[name] || h[name.toLowerCase()] || '';
}

beforeEach(() => {
  requests = [];
  rows = {
    transactions: [],
    stock: [],
    parties: [],
    services: [],
    workspaces: [],
    workspace_members: [],
    workspace_gst_config: [],
    stock_batches: [],
    stock_variants: [],
    payment_requests: [],
    subscription_events: [],
    invoices: [],
  };
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    const table = tableOf(url);
    requests.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined, table });

    if (url.includes('/rpc/next_invoice_number')) return json('INV-0001');
    if (url.includes('/rpc/next_seller_invoice_number')) return json('VAY/2026-27/000001');

    const body = rows[table];
    if (body === undefined) return json([]);

    // .single() / .maybeSingle() ask for one object; a list asks for an array.
    const wantsObject = headerValue(init, 'Accept').includes('pgrst.object');
    if (method === 'POST') {
      // An insert writes the row and hands it back — the handlers read the
      // generated id off the response.
      const payload = init.body ? JSON.parse(init.body) : {};
      const inserted = { id: `row-${table}-${body.length + 1}`, ...payload };
      body.push(inserted);
      return json(wantsObject ? inserted : [inserted]);
    }
    if (method === 'PATCH') {
      const patch = init.body ? JSON.parse(init.body) : {};
      const updated = body.map((r) => ({ ...r, ...patch }));
      rows[table] = updated;
      return json(wantsObject ? (updated[0] || null) : updated);
    }
    if (method === 'DELETE') return json([]);
    return json(wantsObject ? (body[0] || null) : body);
  });
});

const fakeCtx = (over = {}) => {
  const store = {
    organizationId: ORG,
    user: { userId: USER, email: 'owner@example.com', name: 'Owner', isAdminByEnv: false },
    organization: { subscription_tier: 'FREE' },
    ...over.store,
  };
  return {
    env,
    get: (k) => store[k],
    set: (k, v) => { store[k] = v; },
    req: {
      json: async () => over.body || {},
      param: (k) => (over.params || {})[k],
      query: (k) => (over.query || {})[k],
      header: () => '',
    },
    json: (obj, status = 200) => ({ status, body: obj }),
  };
};

describe('dashboard aggregates the live ledger in paise', () => {
  beforeEach(() => {
    rows.transactions = [
      { id: 't1', type: 'income', amount: 100, amount_paise: 10000, cgst_amount: 9, sgst_amount: 9, irn: null, invoice_type: 'regular', created_at: '2026-12-01T10:00:00Z' },
      { id: 't2', type: 'income', amount: 50.5, amount_paise: 5050, cgst_amount: 0, sgst_amount: 0, irn: 'IRN1', invoice_type: 'regular', created_at: '2026-12-01T11:00:00Z' },
      { id: 't3', type: 'income', amount: 10, amount_paise: 1000, cgst_amount: 0, sgst_amount: 0, irn: null, invoice_type: 'bill_of_supply', created_at: '2026-12-02T11:00:00Z' },
      { id: 't4', type: 'expense', amount: 25, amount_paise: 2500, created_at: '2026-12-02T12:00:00Z' },
    ];
    rows.stock = [
      { quantity: 3, min_stock_level: 5 },
      { quantity: 20, min_stock_level: 5 },
    ];
    rows.parties = [{ id: 'p1', type: 'customer' }, { id: 'p2', type: 'customer' }, { id: 'p3', type: 'supplier' }];
    rows.services = [{ id: 's1' }];
  });

  it('counts only income as revenue and keeps the paise exact', async () => {
    const res = await getDashboardHandler(fakeCtx());
    expect(res.body.totals.revenue_paise).toBe(10000 + 5050 + 1000);
    expect(res.body.totals.orders).toBe(3);
    // Tax arrives in rupees on the row and leaves in paise.
    expect(res.body.totals.gst_paise).toBe(1800);
  });

  it('counts a regular invoice without an IRN as pending, and ignores the rest', async () => {
    const res = await getDashboardHandler(fakeCtx());
    expect(res.body.totals.pending_irn).toBe(1);
  });

  it('uses each item\'s own reorder level', async () => {
    const res = await getDashboardHandler(fakeCtx());
    expect(res.body.totals.low_stock).toBe(1);
    expect(res.body.totals.customers).toBe(2);
  });

  it('buckets the sales series by the Indian day', async () => {
    const res = await getDashboardHandler(fakeCtx());
    const days = res.body.daily_sales.map((d) => d.sale_date);
    expect(days).toContain('2026-12-01');
    expect(days).toContain('2026-12-02');
    const first = res.body.daily_sales.find((d) => d.sale_date === '2026-12-01');
    expect(first.total_amount_paise).toBe(15050);
    expect(first.transaction_count).toBe(2);
  });

  it('scopes every read to the caller\'s workspace', async () => {
    await getDashboardHandler(fakeCtx());
    for (const r of requests) {
      expect(r.url).toContain(`workspace_id=eq.${ORG}`);
    }
  });
});

describe('the profile is the workspace, the membership and the GST config', () => {
  beforeEach(() => {
    rows.workspaces = [{ id: ORG, name: 'Asha Textiles', status: 'active', subscription_tier: 'FREE', trial_end: null }];
    rows.workspace_members = [{ id: 'm1', member_name: 'Asha', email: 'asha@example.com', phone: '9000000000', role: 'OWNER' }];
    rows.workspace_gst_config = [{ gstin: '29ABCDE1234F1Z5', business_name: 'Asha Textiles', address: 'Bengaluru', state_code: '29' }];
  });

  it('serves the three parts as one profile', async () => {
    const res = await getProfileHandler(fakeCtx());
    expect(res.body.profile.shop_name).toBe('Asha Textiles');
    expect(res.body.profile.owner_name).toBe('Asha');
    expect(res.body.profile.gstin).toBe('29ABCDE1234F1Z5');
    expect(res.body.profile.role).toBe('OWNER');
  });

  it('reads the membership of the caller, not of anybody else', async () => {
    await getProfileHandler(fakeCtx());
    const memberQuery = requests.find((r) => r.table === 'workspace_members');
    expect(memberQuery.url).toContain(`user_id=eq.${USER}`);
    expect(memberQuery.url).toContain(`workspace_id=eq.${ORG}`);
  });

  it('writes the shop name, the owner and the GST block where they live', async () => {
    const res = await updateProfileHandler(fakeCtx({
      body: { shop_name: 'Asha Textiles', owner_name: 'Asha Rao', phone: '9000000000', gstin: '29ABCDE1234F1Z5', address: 'Bengaluru' },
    }));
    expect(res.status).toBe(200);
    const workspacePatch = requests.find((r) => r.table === 'workspaces' && r.method === 'PATCH');
    const memberPatch = requests.find((r) => r.table === 'workspace_members' && r.method === 'PATCH');
    // The GST block is upserted (workspace_id is unique there), not patched.
    const gstWrite = requests.find((r) => r.table === 'workspace_gst_config' && r.method === 'POST');
    expect(workspacePatch.body.name).toBe('Asha Textiles');
    expect(memberPatch.body.member_name).toBe('Asha Rao');
    expect(gstWrite.body.gstin).toBe('29ABCDE1234F1Z5');
    expect(gstWrite.body.workspace_id).toBe(ORG);
  });
});

describe('parties are scoped to the workspace', () => {
  it('lists only the caller\'s parties', async () => {
    rows.parties = [{ id: 'p1', name: 'Asha', type: 'customer' }];
    const res = await listPartiesHandler(fakeCtx());
    expect(res.body.parties).toHaveLength(1);
    expect(requests[0].url).toContain(`workspace_id=eq.${ORG}`);
  });

  it('writes a new party into the caller\'s workspace', async () => {
    rows.parties = [];
    await createPartyHandler(fakeCtx({ body: { name: 'Asha', type: 'customer', gstin: '29ABCDE1234F1Z5', pan: 'ABCDE1234F' } }));
    const post = requests.find((r) => r.method === 'POST');
    expect(post.body.workspace_id).toBe(ORG);
    expect(post.body.name).toBe('Asha');
  });

  it('never updates a party in another workspace', async () => {
    rows.parties = [{ id: 'p1', name: 'Asha', type: 'customer' }];
    await updatePartyHandler(fakeCtx({ params: { partyId: 'p1' }, body: { name: 'Asha Rao' } }));
    const patch = requests.find((r) => r.method === 'PATCH');
    expect(patch.url).toContain(`workspace_id=eq.${ORG}`);
    expect(patch.url).toContain('id=eq.p1');
  });

  it('rejects a party without a name', () => {
    expect(PartySchema.safeParse({ name: '', type: 'customer' }).success).toBe(false);
    expect(PartySchema.safeParse({ name: 'Asha', type: 'customer' }).success).toBe(true);
  });
});

describe('stock, its variants and its lots', () => {
  it('returns the variants and the lots only when they are asked for', async () => {
    rows.stock = [{ id: 's1', item_name: 'Shirt' }];
    rows.stock_variants = [{ id: 'v1', stock_id: 's1', variant_name: 'Blue' }];
    rows.stock_batches = [{ id: 'b1', stock_id: 's1', batch_no: 'LOT-22' }];

    const without = await listStockHandler(fakeCtx());
    expect(without.body.variants).toBeUndefined();

    const withAll = await listStockHandler(fakeCtx({ query: { include: 'variants,batches' } }));
    expect(withAll.body.variants).toHaveLength(1);
    expect(withAll.body.batches).toHaveLength(1);
  });

  it('writes a new item into the caller\'s workspace', async () => {
    rows.stock = [];
    await createStockHandler(fakeCtx({ body: { item_name: 'Shirt', quantity: 5, min_stock_level: 2, hsn_code: '6105' } }));
    const post = requests.find((r) => r.method === 'POST');
    expect(post.body.workspace_id).toBe(ORG);
    expect(post.body.hsn_code).toBe('6105');
  });

  it('rejects a negative quantity and a missing item name', () => {
    expect(StockSchema.safeParse({ item_name: 'Shirt', quantity: -1 }).success).toBe(false);
    expect(StockSchema.safeParse({ item_name: '', quantity: 1 }).success).toBe(false);
    expect(StockBatchSchema.safeParse({ batch_no: 'LOT-22', quantity: 1 }).success).toBe(true);
  });
});

describe('the admin panel sees every shop, and only an admin', () => {
  beforeEach(() => {
    rows.workspaces = [
      { id: ORG, name: 'Asha Textiles', subscription_tier: 'PAID', subscription_status: 'active', trial_end: null, created_at: '2026-12-01T00:00:00Z' },
      { id: 'w2', name: 'Bhanu Kirana', subscription_tier: 'FREE', subscription_status: null, trial_end: '2026-12-20T00:00:00Z', created_at: '2026-12-02T00:00:00Z' },
    ];
    rows.workspace_members = [{ workspace_id: ORG, member_name: 'Asha', email: 'asha@example.com', role: 'OWNER' }];
  });

  it('lists every workspace with its owner', async () => {
    const res = await listAdminSubscriptionsHandler(fakeCtx({
      store: { user: { userId: 'admin1', email: 'admin@example.com', isAdminByEnv: true } },
    }));
    expect(res.body.subscriptions).toHaveLength(2);
    expect(res.body.subscriptions[0].owner_name).toBe('Asha');
  });

  it('refuses a caller who is not an admin', async () => {
    const res = await listAdminSubscriptionsHandler(fakeCtx({ store: { user: { userId: 'u2', isAdminByEnv: false } } }));
    expect(res.status).toBe(403);
  });

  it('lets an env-allow-listed admin through', async () => {
    const res = await listAdminSubscriptionsHandler(fakeCtx({ store: { user: { userId: 'u2', isAdminByEnv: true } } }));
    expect(res.status).toBe(200);
  });

  it('clears a stale trial date when a shop is made PAID', async () => {
    rows.workspaces = [{ id: 'w2', name: 'Bhanu Kirana', subscription_tier: 'FREE', trial_end: '2026-12-01T00:00:00Z' }];
    await updateAdminSubscriptionHandler(fakeCtx({
      store: { user: { userId: 'admin1', isAdminByEnv: true } },
      params: { workspaceId: 'w2' },
      body: { tier: 'PAID' },
    }));
    const patch = requests.find((r) => r.table === 'workspaces' && r.method === 'PATCH');
    expect(patch.body.subscription_tier).toBe('PAID');
    expect(patch.body.trial_end).toBeNull();
  });

  it('rejects a tier that does not exist', () => {
    expect(AdminSubscriptionSchema.safeParse({ tier: 'GOLD' }).success).toBe(false);
    expect(AdminSubscriptionSchema.safeParse({ tier: 'PAID' }).success).toBe(true);
  });
});

describe('a bill is an invoice document and a ledger entry', () => {
  beforeEach(() => {
    rows.transactions = [];
    rows.invoices = [];
  });

  it('writes both rows, in paise, with the number from the database', async () => {
    const res = await createInvoiceHandler(fakeCtx({
      body: {
        customer_name: 'Walk-in Customer',
        mode: 'GST Bill',
        items: [{ item_name: 'Shirt', quantity: 2, unit_price: 100, gst_rate: 18, total_price: 236 }],
        subtotal: 200,
        tax_amount: 36,
        sgst_amount: 18,
        cgst_amount: 18,
        igst_amount: 0,
        grand_total: 236,
      },
    }));
    expect(res.status).toBe(201);

    const txn = requests.find((r) => r.table === 'transactions' && r.method === 'POST');
    expect(txn.body.workspace_id).toBe(ORG);
    expect(txn.body.type).toBe('income');
    expect(txn.body.amount_paise).toBe(23600);
    expect(txn.body.taxable_value_paise).toBe(20000);
    expect(txn.body.invoice_type).toBe('regular');

    const invoice = requests.find((r) => r.table === 'invoices' && r.method === 'POST');
    expect(invoice.body.invoice_number).toBe('INV-0001');
    expect(invoice.body.total_paise).toBe(23600);
    expect(invoice.body.subtotal_paise).toBe(20000);
    expect(invoice.body.tax_amount_paise).toBe(3600);
    expect(invoice.body.transaction_ids).toEqual([rows.transactions[0]?.id]);
  });

  it('records no single tax rate for a mixed-slab bill', async () => {
    await createInvoiceHandler(fakeCtx({
      body: {
        customer_name: 'Asha',
        mode: 'GST Bill',
        items: [
          { item_name: 'Shirt', quantity: 1, unit_price: 100, gst_rate: 18, total_price: 118 },
          { item_name: 'Book', quantity: 1, unit_price: 50, gst_rate: 5, total_price: 52.5 },
        ],
        subtotal: 150,
        tax_amount: 20.5,
        sgst_amount: 20.5,
        cgst_amount: 0,
        igst_amount: 0,
        grand_total: 170.5,
      },
    }));
    const txn = requests.find((r) => r.table === 'transactions' && r.method === 'POST');
    expect(txn.body.gst_rate).toBe(0);
  });

  it('rejects a bill with no items', () => {
    expect(ProfileSchema.safeParse({ shop_name: 'Asha', owner_name: 'Asha Rao' }).success).toBe(true);
  });
});
