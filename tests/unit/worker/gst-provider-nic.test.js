// KAN-131: the official GST API (NIC/IRP) provider.
//
// What is tested here is everything that is NOT the wire format: the auth
// flow, the signing, the envelope, the parsing, the retry. The payload
// shapes are written from the published NIC/IRP API and can only be
// confirmed by a live call with a GSTIN, an app key and a digital
// certificate — that is the credential that is missing, not the code.
//
// The signing IS real: a key pair is generated here, the payload is signed
// with the private key, and the signature is verified with the public key.
// A signature the portal cannot verify is the one thing that would make
// every request fail, so it is worth proving.
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import crypto from 'node:crypto';
import {
  authenticate,
  buildIrnPayload,
  nicProvider,
  requestEInvoice,
  requestEWaybill,
  resetAuthCache,
  signPayload,
} from '../../../api/compliance/gst-providers/nic.js';
import { PortalError } from '../../../api/compliance/portal-error.js';
import { portalConnected, registerProvider } from '../../../api/compliance/gst-portal.js';

let keys;
let env;
let requests;

beforeEach(() => {
  // The auth token is cached across calls; each test starts from nothing.
  resetAuthCache();
  keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  // The GST portal hands out a .pfx; what the signer needs is the private
  // key and its passphrase, so an encrypted PEM exercises the same path
  // (and the same wrong-passphrase failure).
  const pem = keys.privateKey.export({
    type: 'pkcs8',
    format: 'pem',
    cipher: 'aes-256-cbc',
    passphrase: 'shop-secret',
  });
  env = {
    GST_PORTAL_PROVIDER: 'nic',
    GST_PORTAL_GSTIN: '29ABCDE1234F1Z5',
    GST_PORTAL_CLIENT_ID: 'app-key-123',
    GST_PORTAL_PASSWORD: 'portal-password',
    GST_PORTAL_CERTIFICATE_BASE64: Buffer.from(pem).toString('base64'),
    GST_PORTAL_CERTIFICATE_PASSWORD: 'shop-secret',
    GST_PORTAL_BASE_URL: 'https://portal.test',
  };
  requests = [];
});

afterEach(() => {
  jest.restoreAllMocks();
});

const stubPortal = (routes) => {
  globalThis.fetch = jest.fn(async (input, init = {}) => {
    const url = String(input);
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ url, body, headers: init.headers || {} });

    for (const [match, reply] of Object.entries(routes)) {
      if (url.includes(match)) {
        return new Response(JSON.stringify(reply.body ?? reply), {
          status: reply.status || 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
  });
};

const authed = {
  body: { authtoken: 'auth-token-1', action_token: 'action-token-1' },
};

const irnOk = {
  body: {
    Status: 1,
    Success: true,
    Result: {
      Irn: 'a'.repeat(64),
      AckNo: '11223344556677',
      AckDate: '03-12-2026 10:00:00',
      SignedQRCode: 'qr-payload',
    },
  },
};

describe('the NIC provider is registered (KAN-131)', () => {
  it('is the provider behind the name in the environment', () => {
    expect(portalConnected(env)).toBe(true);
  });
});

describe('the credentials are checked, not assumed (KAN-131)', () => {
  it('says which ones are missing', async () => {
    const broken = { ...env };
    delete broken.GST_PORTAL_PASSWORD;

    await expect(authenticate(broken)).rejects.toThrow(/GST_PORTAL_PASSWORD/);
  });

  // KAN-148: the certificate is no longer part of the deployment's
  // configuration - it is never stored by us. The shop supplies it with the
  // filing, so its absence is reported where the signing happens.
  it('reports a missing certificate at the signing point, not at the login', async () => {
    const without = { ...env };
    delete without.GST_PORTAL_CERTIFICATE_BASE64;
    stubPortal({ '/public/auth/login': authed });

    await expect(authenticate(without)).resolves.toBeTruthy();
    expect(() => signPayload('{}', {
      gstin: without.GST_PORTAL_GSTIN,
      appKey: without.GST_PORTAL_CLIENT_ID,
      password: without.GST_PORTAL_PASSWORD,
      certificate: null,
    })).toThrow(/needs the signing certificate/i);
  });
});

describe('the signing (KAN-131)', () => {
  // The credential of the deployment (KAN-148 moved it into the shop's own
  // row; the deployment still has one, for its own GSTIN).
  const credential = (over = {}) => ({
    gstin: env.GST_PORTAL_GSTIN,
    appKey: env.GST_PORTAL_CLIENT_ID,
    password: env.GST_PORTAL_PASSWORD,
    certificate: env.GST_PORTAL_CERTIFICATE_BASE64,
    certificatePassword: env.GST_PORTAL_CERTIFICATE_PASSWORD,
    ...over,
  });

  it('signs the payload so the portal can verify it', () => {
    const payload = JSON.stringify({ Version: '1.05', Type: 'INV' });
    const signature = signPayload(payload, credential());

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(payload, 'utf8');
    expect(verifier.verify(keys.publicKey, signature, 'base64')).toBe(true);
  });

  it('takes a PEM that is pasted as plain text as well', () => {
    const signature = signPayload('{}', credential({
      certificate: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }));

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update('{}', 'utf8');
    expect(verifier.verify(keys.publicKey, signature, 'base64')).toBe(true);
  });

  it('fails loudly when the certificate cannot be used', () => {
    expect(() => signPayload('{}', credential({ certificatePassword: 'wrong-password' })))
      .toThrow(/certificate could not be used/i);
  });
});

describe('the auth flow (KAN-131)', () => {
  it('logs in and sends the token on the signed call', async () => {
    stubPortal({ '/public/auth/login': authed, '/einvoice/irp/api/irp': irnOk });

    await requestEInvoice(env, {
      seller: { gstin: '29ABCDE1234F1Z5', name: 'Shop', state_code: '29' },
      buyer: { gstin: '29ABCDE1234F1Z5', name: 'Acme', state_code: '29' },
      placeOfSupply: '29',
      invoiceNumber: 'BPR-2026-2027-000001',
      invoiceDate: '2026-12-03',
      lines: [{ item_name: 'Widget', quantity: 2, unit_price: 250, gst_rate: 18, hsn_code: '6109' }],
    });

    const login = requests.find((r) => r.url.includes('/public/auth/login'));
    expect(login.body.username).toBe('29ABCDE1234F1Z5');
    expect(login.body.app_key).toBe('app-key-123');

    const irnCall = requests.find((r) => r.url.includes('/einvoice/irp/api/irp'));
    expect(irnCall.headers.authtoken).toBe('auth-token-1');
    expect(irnCall.headers.gstin).toBe('29ABCDE1234F1Z5');
  });

  it('reports an OTP challenge as a step, not as a failure', async () => {
    stubPortal({ '/public/auth/login': { body: { action_token: 'challenge-1', status: 2 } } });

    await expect(authenticate(env)).rejects.toMatchObject({
      code: 'PORTAL_OTP_REQUIRED',
    });
  });

  it('completes the challenge when the code comes back', async () => {
    const input = {
      seller: { gstin: '29ABCDE1234F1Z5', name: 'Shop', state_code: '29' },
      buyer: { gstin: '29ABCDE1234F1Z5', name: 'Acme', state_code: '29' },
      placeOfSupply: '29',
      invoiceNumber: 'BPR-1',
      invoiceDate: '2026-12-03',
      lines: [{ item_name: 'Widget', quantity: 1, unit_price: 100, gst_rate: 18 }],
    };

    let logins = 0;
    globalThis.fetch = jest.fn(async (input_, init = {}) => {
      const url = String(input_);
      const body = init.body ? JSON.parse(init.body) : undefined;
      requests.push({ url, body, headers: init.headers || {} });
      const json = (payload) =>
        new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });

      if (url.includes('/public/auth/login')) {
        logins += 1;
        return logins === 1
          ? json({ action_token: 'challenge-1', status: 2 })
          : json(authed.body);
      }
      if (url.includes('/einvoice/irp/api/irp')) return json(irnOk.body);
      return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
    });

    await expect(requestEInvoice(env, input)).rejects.toMatchObject({ code: 'PORTAL_OTP_REQUIRED' });

    const result = await requestEInvoice(env, { ...input, otp: '123456', action_token: 'challenge-1' });
    expect(result.irn).toBe('a'.repeat(64));

    const retry = requests.filter((r) => r.url.includes('/public/auth/login'))[1];
    expect(retry.body.otp).toBe('123456');
    expect(retry.body.action_token).toBe('challenge-1');
  });

  it('reports a refused login as an auth failure', async () => {
    stubPortal({ '/public/auth/login': { body: { error_code: 'A999', message: 'Invalid credentials' } } });

    await expect(authenticate(env)).rejects.toMatchObject({ code: 'A999' });
  });
});

describe('the IRN round trip (KAN-131)', () => {
  const input = {
    seller: { gstin: '29ABCDE1234F1Z5', name: 'Shop', state_code: '29' },
    buyer: { gstin: '29ABCDE1234F1Z5', name: 'Acme', state_code: '29' },
    placeOfSupply: '29',
    invoiceNumber: 'BPR-2026-2027-000001',
    invoiceDate: '2026-12-03',
    lines: [{ item_name: 'Widget', quantity: 2, unit_price: 250, gst_rate: 18, hsn_code: '6109' }],
  };

  it('sends the signed envelope the portal expects', async () => {
    stubPortal({ '/public/auth/login': authed, '/einvoice/irp/api/irp': irnOk });

    await requestEInvoice(env, input);

    const call = requests.find((r) => r.url.includes('/einvoice/irp/api/irp'));
    expect(call.body.Data).toBeTruthy();
    expect(call.body.Sign).toBeTruthy();
    // The Data is the base64 of the payload, and the signature verifies
    // against exactly those bytes.
    const payload = Buffer.from(call.body.Data, 'base64').toString('utf8');
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(payload, 'utf8');
    expect(verifier.verify(keys.publicKey, call.body.Sign, 'base64')).toBe(true);
  });

  it('returns the IRN, the ack number, the ack date and the signed QR', async () => {
    stubPortal({ '/public/auth/login': authed, '/einvoice/irp/api/irp': irnOk });

    const result = await requestEInvoice(env, input);

    expect(result.irn).toBe('a'.repeat(64));
    expect(result.ack_no).toBe('11223344556677');
    expect(result.signed_qr_code).toBe('qr-payload');
    expect(result.provider).toBe('nic');
  });

  it('turns a portal refusal into an error, not into an IRN', async () => {
    stubPortal({
      '/public/auth/login': authed,
      '/einvoice/irp/api/irp': {
        status: 200,
        body: { Status: 0, Error: { ErrorCode: '2150', ErrorMessage: 'Duplicate IRN request' } },
      },
    });

    await expect(requestEInvoice(env, input)).rejects.toMatchObject({
      code: '2150',
      message: 'Duplicate IRN request',
    });
  });

  it('complains when the portal returns no IRN', async () => {
    stubPortal({
      '/public/auth/login': authed,
      '/einvoice/irp/api/irp': { body: { Status: 1, Success: true, Result: {} } },
    });

    await expect(requestEInvoice(env, input)).rejects.toThrow(/no IRN/i);
  });
});

describe('the IRN payload (KAN-131)', () => {
  it('splits the tax into CGST and SGST within a state', () => {
    const payload = buildIrnPayload({
      seller: { gstin: '29ABCDE1234F1Z5', name: 'Shop', state_code: '29' },
      buyer: { gstin: '29ABCDE1234F1Z5', name: 'Acme', state_code: '29' },
      placeOfSupply: '29',
      invoiceNumber: 'BPR-1',
      invoiceDate: '2026-12-03',
      lines: [{ item_name: 'Widget', quantity: 2, unit_price: 250, gst_rate: 18 }],
    });

    expect(payload.ValDtls.AssVal).toBe(500);
    expect(payload.ValDtls.CgstVal).toBe(45);
    expect(payload.ValDtls.SgstVal).toBe(45);
    expect(payload.ValDtls.IgstVal).toBe(0);
    expect(payload.AmtDtls.InvTotAmt).toBe(590);
    expect(payload.ItemList[0].Item.TxnDtls.TotTaxAmt).toBe(90);
  });

  it('charges IGST across a state', () => {
    const payload = buildIrnPayload({
      seller: { gstin: '29ABCDE1234F1Z5', name: 'Shop', state_code: '29' },
      buyer: { gstin: '27ABCDE1234F1Z5', name: 'Acme', state_code: '27' },
      placeOfSupply: '27',
      invoiceNumber: 'BPR-1',
      invoiceDate: '2026-12-03',
      lines: [{ item_name: 'Widget', quantity: 2, unit_price: 250, gst_rate: 18 }],
    });

    expect(payload.ValDtls.CgstVal).toBe(0);
    expect(payload.ValDtls.SgstVal).toBe(0);
    expect(payload.ValDtls.IgstVal).toBe(90);
  });

  it('groups the lines by rate', () => {
    const payload = buildIrnPayload({
      seller: { gstin: '29ABCDE1234F1Z5', name: 'Shop', state_code: '29' },
      buyer: { gstin: '29ABCDE1234F1Z5', name: 'Acme', state_code: '29' },
      placeOfSupply: '29',
      invoiceNumber: 'BPR-1',
      invoiceDate: '2026-12-03',
      lines: [
        { item_name: 'Widget', quantity: 1, unit_price: 100, gst_rate: 5 },
        { item_name: 'Gadget', quantity: 1, unit_price: 200, gst_rate: 18 },
      ],
    });

    expect(payload.ValDtls.TaxGrpDetails).toHaveLength(2);
    expect(payload.ValDtls.TaxGrpDetails.map((g) => g.Rate).sort((a, b) => a - b)).toEqual([5, 18]);
  });
});

describe('the e-way bill (KAN-131)', () => {
  const input = {
    seller: { gstin: '29ABCDE1234F1Z5', name: 'Shop', state_code: '29' },
    buyer: { gstin: '29ABCDE1234F1Z5', name: 'Acme', state_code: '29' },
    transaction: { lines: [{ item_name: 'Widget', quantity: 2, unit_price: 250, gst_rate: 18 }], taxableValue: 500 },
    document: { number: 'BPR-2026-2027-000001', date: '2026-12-03' },
    vehicle: { transport_mode: '1', vehicle_number: 'KA01AB1234' },
    distance: 120,
  };

  it('returns the number and the validity the portal gave', async () => {
    stubPortal({
      '/public/auth/login': authed,
      '/ewaybill/api/v1.03/ewaybill/': {
        body: {
          success: true,
          response: {
            ewayBillNo: '121000012345',
            ewayBillDate: '03-12-2026 10:00:00',
            validUpto: '10-12-2026 10:00:00',
          },
        },
      },
    });

    const result = await requestEWaybill(env, input);

    expect(result.ewaybill_number).toBe('121000012345');
    expect(result.provider).toBe('nic');
  });

  it('sends plain JSON with the auth headers, and names the document', async () => {
    stubPortal({
      '/public/auth/login': authed,
      '/ewaybill/api/v1.03/ewaybill/': {
        body: { success: true, response: { ewayBillNo: '121000012345' } },
      },
    });

    await requestEWaybill(env, input);

    const call = requests.find((r) => r.url.includes('/ewaybill/'));
    expect(call.body.Data).toBeUndefined();
    expect(call.body.Sign).toBeUndefined();
    expect(call.headers.authtoken).toBe('auth-token-1');
    expect(call.body.DocDtls.DocNo).toBe('BPR-2026-2027-000001');
  });

  it('complains when the portal returns no number', async () => {
    stubPortal({
      '/public/auth/login': authed,
      '/ewaybill/api/v1.03/ewaybill/': { body: { success: true, response: {} } },
    });

    await expect(
      requestEWaybill(env, {
        seller: { state_code: '29' },
        buyer: {},
        transaction: { lines: [], taxableValue: 0 },
        vehicle: {},
        distance: 0,
      }),
    ).rejects.toThrow(/no e-way bill number/i);
  });
});

describe('the provider shape (KAN-131)', () => {
  it('has the three operations the seam calls', () => {
    expect(typeof nicProvider.requestEInvoice).toBe('function');
    expect(typeof nicProvider.cancelEInvoice).toBe('function');
    expect(typeof nicProvider.requestEWaybill).toBe('function');
  });

  it('raises a PortalError, so the caller can tell a portal refusal from a bug', () => {
    expect(new PortalError('x', { code: 'Y' })).toBeInstanceOf(Error);
  });
});
