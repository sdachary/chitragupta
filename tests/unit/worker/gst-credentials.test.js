// KAN-148: the GST portal credentials belong to the shop, not to the deployment.
//
// The portal ties the GSTIN, the app key, the password and the signing
// certificate to ONE GSTIN, so a deployment-wide credential can only ever file
// for one shop. The provider used to read all four from the deployment
// environment (GST_PORTAL_*): a second shop's invoice would be signed with the
// first shop's certificate, and the portal would refuse it - correctly, but
// only after we sent it.
//
// These pin the four things that close it:
//   * the credential is per shop and per GSTIN, encrypted at rest;
//   * the deployment's own credential is used for its own GSTIN and nobody
//     else's;
//   * a credential whose GSTIN is not the seller GSTIN on the bill is refused
//     where the signing happens;
//   * the private signing certificate is never stored - the owner's call.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encryptSecret, decryptSecret } from '../../../api/utils/crypto.js';
import { getPortalCredential } from '../../../api/compliance/gst-credentials.js';
import {
  listGstCredentialsHandler,
  putGstCredentialHandler,
  deleteGstCredentialHandler,
} from '../../../api/compliance/handlers/gst-credentials.js';
import { createEInvoiceHandler } from '../../../api/business/handlers/transactions.js';
import { requestEInvoice } from '../../../api/compliance/gst-providers/nic.js';
import { registerProvider } from '../../../api/compliance/gst-portal.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

const migration = read('supabase/migrations/20261204005_gst_credentials.sql');

const GSTIN = '29ABCDE1234F1Z5';
const OTHER_GSTIN = '27ABCDE1234F1Z5';
const MASTER_KEY = Buffer.from(Array(32).fill(7)).toString('base64');

const env = {
  SUPABASE_URL: 'https://pgrst.example',
  SUPABASE_SERVICE_ROLE_KEY: 'sk-test',
  SUPABASE_SCHEMA: 'chitragupta',
  GST_CREDENTIALS_KEY: MASTER_KEY,
  GST_PORTAL_PROVIDER: 'fake',
  GST_PORTAL_GSTIN: GSTIN,
  GST_PORTAL_CLIENT_ID: 'deployment-app-key',
  GST_PORTAL_PASSWORD: 'deployment-password',
};

const json = (v) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });

const ctx = ({ body = {}, params = {}, handlerEnv = env } = {}) => ({
  env: handlerEnv,
  get: (key) => (key === 'organizationId' ? 'org-1' : key === 'user' ? { userId: 'user-1' } : undefined),
  req: { json: async () => body, param: (k) => params[k], header: () => null },
  json: (payload, status) => ({ body: payload, status }),
});

let requests;
let rows;

const shopCredentialRow = async (over = {}) => ({
  id: 'cred-1',
  workspace_id: 'org-1',
  gstin: GSTIN,
  app_key_enc: await encryptSecret(env, 'shop-app-key'),
  password_enc: await encryptSecret(env, 'shop-password'),
  created_at: '2026-12-04T00:00:00.000Z',
  updated_at: '2026-12-04T00:00:00.000Z',
  ...over,
});

beforeEach(async () => {
  requests = [];
  // A portal that answers, so the filing gets as far as the credential.
  portal = {
    requestEInvoice: jest.fn(async () => ({ irn: 'a'.repeat(64), provider: 'fake' })),
    cancelEInvoice: jest.fn(async () => ({ irn: 'a'.repeat(64), provider: 'fake' })),
    requestEWaybill: jest.fn(async () => ({ ewaybill_number: '121000012345', provider: 'fake' })),
  };
  registerProvider('fake', portal);
  rows = {
    workspace_gst_config: [{ gstin: GSTIN, business_name: 'Acme Ltd', address: 'Street 1', state_code: '29' }],
    workspace_gst_credentials: [await shopCredentialRow()],
    transactions: [{ id: 'txn-1', workspace_id: 'org-1', type: 'income', amount: 500, customer_name: 'Acme Ltd', irn: null }],
    invoices: [{ id: 'inv-1', invoice_number: 'BPR-2026-000001', invoice_date: '2026-12-03', customer_name: 'Acme Ltd', items: [], total: 500 }],
    einvoices: [],
    ewaybills: [],
  };

  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    const accept = new Headers(init.headers || {}).get('Accept') || '';
    const wantsOne = accept.includes('vnd.pgrst.object');
    requests.push({ url, method, body });

    // The GST portal's login, when a test talks to the real provider.
    if (url.includes('/public/auth/login')) return json({ authtoken: 'auth-token-1' });

    if (url.includes('/rest/v1/workspace_gst_config')) return json(rows.workspace_gst_config);
    if (url.includes('/rest/v1/workspace_gst_credentials')) {
      if (method === 'POST') {
        rows.workspace_gst_credentials = [{ id: 'cred-1', ...body }];
        return json(wantsOne ? rows.workspace_gst_credentials[0] : rows.workspace_gst_credentials);
      }
      if (method === 'DELETE') {
        rows.workspace_gst_credentials = [];
        return json([]);
      }
      const found = rows.workspace_gst_credentials[0] || null;
      return json(wantsOne ? found : (found ? [found] : []));
    }
    if (url.includes('/rest/v1/transactions') && method === 'PATCH') {
      rows.transactions[0] = { ...rows.transactions[0], ...body };
      return json(rows.transactions[0]);
    }
    if (url.includes('/rest/v1/transactions')) return json(rows.transactions[0]);
    if (url.includes('/rest/v1/invoices')) return json(rows.invoices);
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
    if (url.includes('/rest/v1/audit_logs') && method === 'POST') return json([]);
    return json([]);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('the credential store (KAN-148)', () => {
  it('is per shop and per GSTIN', () => {
    expect(migration).toMatch(/workspace_id uuid NOT NULL REFERENCES chitragupta\.workspaces\(id\) ON DELETE CASCADE/);
    expect(migration).toMatch(/CONSTRAINT workspace_gst_credentials_workspace_gstin_key UNIQUE \(workspace_id, gstin\)/);
  });

  it('holds the app key and the password encrypted', () => {
    expect(migration).toMatch(/app_key_enc text NOT NULL/);
    expect(migration).toMatch(/password_enc text NOT NULL/);
  });

  // The owner's call (2026-12-04): we never hold a customer's private signing
  // key. The schema says so, so the decision cannot be quietly reversed by a
  // later migration that adds a column.
  it('has nowhere to put a signing certificate', () => {
    const table = migration.slice(
      migration.indexOf('CREATE TABLE'),
      migration.indexOf('CREATE INDEX'),
    );
    expect(table).not.toMatch(/certificate/i);
  });

  it('is the API\'s table alone', () => {
    expect(migration).toMatch(/ALTER TABLE chitragupta\.workspace_gst_credentials ENABLE ROW LEVEL SECURITY/);
    expect(migration).toMatch(/REVOKE ALL ON chitragupta\.workspace_gst_credentials FROM PUBLIC, anon, authenticated/);
    expect(migration).toMatch(/GRANT ALL ON chitragupta\.workspace_gst_credentials TO service_role/);
  });
});

describe('the encryption (KAN-148)', () => {
  it('does not leave the password in the row', async () => {
    const sealed = await encryptSecret(env, 'shop-password');
    expect(sealed).not.toContain('shop-password');
    expect(await decryptSecret(env, sealed)).toBe('shop-password');
  });

  it('is a different ciphertext every time', async () => {
    const a = await encryptSecret(env, 'same');
    const b = await encryptSecret(env, 'same');
    expect(a).not.toBe(b);
  });

  it('refuses to store anything without the master key', async () => {
    await expect(encryptSecret({ ...env, GST_CREDENTIALS_KEY: undefined }, 'x'))
      .rejects.toThrow(/CONFIG_ERROR: GST_CREDENTIALS_KEY is required/);
  });

  it('cannot be opened with another key', async () => {
    const sealed = await encryptSecret(env, 'shop-password');
    const other = { ...env, GST_CREDENTIALS_KEY: Buffer.from(Array(32).fill(9)).toString('base64') };
    await expect(decryptSecret(other, sealed)).rejects.toBeTruthy();
  });
});

describe('whose credential is used (KAN-148)', () => {
  // A database stub that answers the query the way PostgREST does: the row
  // that matches every filter, or nothing.
  const stubDb = (credentials = rows.workspace_gst_credentials) => {
    const filters = [];
    const builder = {
      select: () => builder,
      eq: (column, value) => { filters.push([column, value]); return builder; },
      maybeSingle: async () => ({
        data: credentials.find((r) => filters.every(([column, value]) => r[column] === value)) || null,
        error: null,
      }),
    };
    return { from: () => builder };
  };

  it('is the shop\'s own credential, opened', async () => {
    const credential = await getPortalCredential(stubDb(), env, 'org-1', GSTIN);

    expect(credential.source).toBe('shop');
    expect(credential.appKey).toBe('shop-app-key');
    expect(credential.password).toBe('shop-password');
  });

  it('is not the deployment\'s credential when the shop has one', async () => {
    const credential = await getPortalCredential(stubDb(), env, 'org-1', GSTIN);
    expect(credential.appKey).not.toBe('deployment-app-key');
  });

  it('falls back to the deployment\'s credential for the deployment\'s own GSTIN', async () => {
    const credential = await getPortalCredential(stubDb([]), env, 'org-1', GSTIN);

    expect(credential.source).toBe('deployment');
    expect(credential.appKey).toBe('deployment-app-key');
  });

  it('gives another shop nothing - the deployment\'s credential is not for it', async () => {
    const credential = await getPortalCredential(stubDb([]), env, 'org-1', OTHER_GSTIN);

    expect(credential).toBeNull();
  });

  it('gives nothing when the bill has no GSTIN at all', async () => {
    expect(await getPortalCredential(stubDb([]), env, 'org-1', null)).toBeNull();
  });

  it('does not use another shop\'s credential', async () => {
    const otherShop = await shopCredentialRow({ workspace_id: 'org-2', app_key_enc: await encryptSecret(env, 'other-shop-app-key') });
    const credential = await getPortalCredential(stubDb([otherShop]), env, 'org-1', GSTIN);

    // The row belongs to another workspace, so it is not found. What is left
    // is the deployment's own credential, which is for the deployment's GSTIN
    // - and for nobody else's.
    expect(credential.appKey).not.toBe('other-shop-app-key');
  });
});

describe('the routes (KAN-148)', () => {
  it('stores the credential encrypted and never sends it back', async () => {
    const put = await putGstCredentialHandler(ctx({
      body: { app_key: 'new-app-key', password: 'new-password' },
      params: { gstin: GSTIN },
    }));

    expect(put.status).toBeUndefined();
    const written = requests.find((r) => r.url.includes('/workspace_gst_credentials') && r.method === 'POST');
    expect(written.body.app_key_enc).toBeTruthy();
    expect(written.body.password_enc).toBeTruthy();
    expect(written.body.app_key_enc).not.toContain('new-app-key');
    expect(written.body.password_enc).not.toContain('new-password');
    expect(JSON.stringify(put.body)).not.toContain('new-password');

    const list = await listGstCredentialsHandler(ctx());
    expect(JSON.stringify(list.body)).not.toContain('new-password');
    expect(JSON.stringify(list.body)).not.toContain('new-app-key');
    expect(list.body.credentials[0].gstin).toBe(GSTIN);
  });

  it('refuses a signing certificate - we never store a customer\'s private key', async () => {
    const res = await putGstCredentialHandler(ctx({
      body: { app_key: 'k', password: 'p', certificate: '-----BEGIN PRIVATE KEY-----' },
      params: { gstin: GSTIN },
    }));

    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/never stored/i);
    expect(requests.filter((r) => r.method === 'POST' && r.url.includes('/workspace_gst_credentials'))).toHaveLength(0);
  });

  it('says what is missing when the deployment has no master key', async () => {
    const res = await putGstCredentialHandler(ctx({
      body: { app_key: 'new-app-key', password: 'new-password' },
      params: { gstin: GSTIN },
      handlerEnv: { ...env, GST_CREDENTIALS_KEY: undefined },
    }));

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('CONFIG_ERROR');
  });

  it('revokes the credential of one GSTIN', async () => {
    const res = await deleteGstCredentialHandler(ctx({ params: { gstin: GSTIN } }));

    expect(res.body.revoked).toBe(true);
    expect(rows.workspace_gst_credentials).toHaveLength(0);
  });

  it('rejects a GSTIN that is not one', async () => {
    const res = await putGstCredentialHandler(ctx({
      body: { app_key: 'new-app-key', password: 'new-password' },
      params: { gstin: 'not-a-gstin' },
    }));

    expect(res.status).toBe(400);
  });
});

describe('the guard at the signing point (KAN-148)', () => {
  const input = {
    seller: { gstin: GSTIN, name: 'Shop', state_code: '29' },
    buyer: { gstin: GSTIN, name: 'Acme', state_code: '29' },
    placeOfSupply: '29',
    invoiceNumber: 'BPR-1',
    invoiceDate: '2026-12-03',
    lines: [{ item_name: 'Widget', quantity: 1, unit_price: 100, gst_rate: 18 }],
  };

  it('refuses a credential that is not the seller GSTIN on the bill', async () => {
    await expect(requestEInvoice(env, {
      ...input,
      credentials: { gstin: OTHER_GSTIN, appKey: 'k', password: 'p' },
    })).rejects.toMatchObject({ code: 'PORTAL_CREDENTIAL_MISMATCH' });
  });

  it('refuses to sign without the certificate, and says where it comes from', async () => {
    await expect(requestEInvoice(env, {
      ...input,
      credentials: { gstin: GSTIN, appKey: 'k', password: 'p' },
    })).rejects.toMatchObject({ code: 'PORTAL_CERTIFICATE_REQUIRED' });
  });
});

describe('the filing (KAN-148)', () => {
  it('refuses to file for a shop that has no credential', async () => {
    rows.workspace_gst_credentials = [];
    rows.workspace_gst_config = [{ gstin: OTHER_GSTIN, business_name: 'Acme Ltd', address: 'Street 1', state_code: '29' }];

    const res = await createEInvoiceHandler(ctx({ body: {}, params: { txn_id: 'txn-1' } }));

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PORTAL_CREDENTIAL_MISSING');
  });

  it('uses the certificate for the call and never writes it to the request row', async () => {
    const res = await createEInvoiceHandler(ctx({
      body: { certificate: '-----BEGIN PRIVATE KEY-----', certificate_password: 'secret' },
      params: { txn_id: 'txn-1' },
    }));

    // The provider got it - that is what it is for.
    const call = portal.requestEInvoice.mock.calls[0][1];
    expect(call.credentials.certificate).toBe('-----BEGIN PRIVATE KEY-----');

    // The row does not, and neither does the audit.
    const written = rows.einvoices[0] || {};
    expect(JSON.stringify(written)).not.toContain('BEGIN PRIVATE KEY');
    expect(JSON.stringify(written)).not.toContain('secret');
    expect(JSON.stringify(requests.filter((r) => r.url.includes('/audit_logs')))).not.toContain('BEGIN PRIVATE KEY');
    expect(res.status).toBe(201);
  });
});

describe('key rotation (crypto agility)', () => {
  it('decrypts with the previous key and re-encrypts with the primary', async () => {
    const oldKey = Buffer.from(Array(32).fill(3)).toString('base64');
    const newKey = Buffer.from(Array(32).fill(4)).toString('base64');
    const sealedWithOld = await encryptSecret({ GST_CREDENTIALS_KEY: oldKey }, 'rotating-secret');

    const rotatedEnv = { GST_CREDENTIALS_KEY: newKey, GST_CREDENTIALS_KEY_PREV: oldKey };
    expect(await decryptSecret(rotatedEnv, sealedWithOld)).toBe('rotating-secret');

    const resealed = await encryptSecret(rotatedEnv, 'rotating-secret');
    // new ciphertext opens with primary only
    expect(await decryptSecret({ GST_CREDENTIALS_KEY: newKey }, resealed)).toBe('rotating-secret');
    // old key alone can no longer open the re-sealed value
    await expect(decryptSecret({ GST_CREDENTIALS_KEY: oldKey }, resealed)).rejects.toBeTruthy();
  });
});
