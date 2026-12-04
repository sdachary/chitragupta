// The official GST API (NIC / IRP) provider.
//
// This is the only file that knows what the GST portal's HTTP looks like.
// Everything else in the app talks to the seam in api/compliance/gst-portal.js.
//
// The shape of the API, as published by the GSTN:
//   * authenticate: POST {base}/public/auth/login with the GSTIN, the
//     password and the app key; the answer carries an auth token, and for an
//     authorised signatory it may ask for an OTP (an OTP challenge is not a
//     failure — it is a step, and the error says so);
//   * the IRN e-invoice (and its cancel) take a signed payload: the request
//     body is { Data: base64(json), Sign: base64(RSA-SHA256(json)) } and the
//     headers carry the GSTIN, the app key, the auth token and the action
//     token;
//   * the e-way bill takes plain JSON with the same headers;
//   * an e-invoice answer carries the IRN, the ack number, the ack date and
//     the signed QR code; an error carries a code and a message.
//
// ponytail: the wire format below is written from the published NIC/IRP
// API and has NOT been run against the live portal - that needs a GSTIN, an
// app key and a digital certificate, and it is the credentials that are
// missing, not the code. Everything that is not the wire format (the auth
// flow, the signing, the envelope, the parsing, the retry) is covered by
// tests against a stub. The first live call is what will confirm the
// payload shapes.

import crypto from 'node:crypto';
import { PortalError } from '../portal-error.js';

const DEFAULT_BASE_URL = 'https://api.gst.gov.in';

// The auth token lives for a while; the login is the slow, rate-limited
// call, so it is done once per credential and reused.
const tokenCache = new Map();

/** Forget every cached token. Used when the credentials change, and by the tests. */
export function resetAuthCache() {
  tokenCache.clear();
}

/** Money is integer paise (the project rule); the portal wants rupees. */
const rupees = (paise) => Number((paise / 100).toFixed(2));

function baseUrl(env) {
  return (env.GST_PORTAL_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

/**
 * The signing key: a PEM, base64-encoded (a PEM pasted as plain text also
 * works).
 *
 * The portal hands out a .pfx (PKCS#12) and no runtime we run in can read
 * one — Node does not either. The one openssl line that turns the .pfx into
 * a PEM is in docs/DEPLOYMENT.md; the PEM keeps the passphrase, so the
 * secret is still protected by it.
 */
function certificateBytes(value) {
  if (!value) return null;
  if (Buffer.isBuffer(value)) return value;
  const raw = String(value).trim();
  if (!raw) return null;
  if (raw.startsWith('-----BEGIN')) return Buffer.from(raw, 'utf8');
  return Buffer.from(raw, 'base64');
}

/**
 * The credentials of this call, or nothing at all — checked, not assumed.
 *
 * They come from the shop (KAN-148): the portal ties the GSTIN, the app key,
 * the password and the signing certificate to ONE GSTIN, so a deployment-wide
 * credential can only ever file for one shop. The deployment's own credential
 * is still read as the fallback, for the deployment's own GSTIN.
 *
 * The certificate is not required here: the owner decided we never hold a
 * customer's private signing key, so it is supplied per filing and used for
 * that call only. The signing path is where its absence is reported.
 */
function credentials(env, override) {
  const src = override || {
    gstin: env.GST_PORTAL_GSTIN,
    appKey: env.GST_PORTAL_CLIENT_ID,
    password: env.GST_PORTAL_PASSWORD,
    certificate: env.GST_PORTAL_CERTIFICATE_BASE64,
    certificatePassword: env.GST_PORTAL_CERTIFICATE_PASSWORD || '',
  };
  const missing = [];
  if (!src.gstin) missing.push(override ? 'gstin' : 'GST_PORTAL_GSTIN');
  if (!src.appKey) missing.push(override ? 'app key' : 'GST_PORTAL_CLIENT_ID');
  if (!src.password) missing.push(override ? 'password' : 'GST_PORTAL_PASSWORD');
  if (missing.length) {
    throw new PortalError(`The GST portal is not configured: ${missing.join(', ')} are missing.`, {
      code: 'PORTAL_NOT_CONFIGURED',
      retryable: false,
    });
  }
  return {
    gstin: src.gstin,
    appKey: src.appKey,
    password: src.password,
    certificate: src.certificate || null,
    certificatePassword: src.certificatePassword || '',
  };
}

/**
 * The credential must be the one the bill is filed under.
 *
 * A shop's credential signed onto another shop's invoice is the exact failure
 * KAN-148 exists to stop. The portal would refuse it - correctly, but only
 * after we sent it - so the check is here, where the signing happens.
 */
function assertCredentialMatchesSeller(cred, seller) {
  const billGstin = String(seller?.gstin || '').trim().toUpperCase();
  if (!billGstin) return;
  if (String(cred.gstin || '').trim().toUpperCase() !== billGstin) {
    throw new PortalError(
      `The GST portal credential is for ${cred.gstin}, and this bill is for ${billGstin}. A bill is filed under its own seller GSTIN, so the credential has to match it.`,
      { code: 'PORTAL_CREDENTIAL_MISMATCH', retryable: false },
    );
  }
}

/**
 * Sign a payload with the GSTIN's digital certificate.
 *
 * The portal wants the RSA-SHA256 signature of the exact JSON string that is
 * sent, base64-encoded. The certificate is the private key the shop
 * downloaded from the GST portal (as a PEM — see certificateBytes).
 *
 * The certificate is never stored by us (the owner's call, 2026-12-04): it is
 * supplied with the filing, used for that call and written nowhere.
 */
export function signPayload(payload, cred) {
  const certificate = certificateBytes(cred?.certificate);
  const certificatePassword = cred?.certificatePassword || '';
  if (!certificate) {
    throw new PortalError(
      'This filing needs the signing certificate of the GSTIN. It is never stored: paste it with the filing, and it is used for that call only.',
      { code: 'PORTAL_CERTIFICATE_REQUIRED', retryable: false },
    );
  }
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(payload, 'utf8');
  try {
    // The key is read explicitly, so an encrypted PEM and its passphrase
    // are handled the same way in every runtime.
    const key = crypto.createPrivateKey({ key: certificate, passphrase: certificatePassword });
    return signer.sign(key, 'base64');
  } catch (e) {
    throw new PortalError(`The GST certificate could not be used: ${e.message}`, {
      code: 'PORTAL_CERTIFICATE_ERROR',
      retryable: false,
    });
  }
}

/**
 * Authenticate with the portal.
 *
 * The answer is an auth token. If the GSTIN has an authorised signatory,
 * the portal asks for an OTP instead: that is a step, not a failure, and it
 * is reported as an OTP challenge so the caller can ask the merchant for the
 * code.
 */
export async function authenticate(env, { otp, actionToken } = {}, cred = null) {
  const { gstin, appKey, password } = cred || credentials(env);
  // The password is part of the key: a changed password must not go on
  // using the token the old one earned.
  const fingerprint = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const cacheKey = `${gstin}:${appKey}:${fingerprint}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && !otp && !actionToken && cached.expiresAt > Date.now()) {
    return cached;
  }

  const body = { username: gstin, password, app_key: appKey };
  if (otp) body.otp = otp;
  if (actionToken) body.action_token = actionToken;

  const res = await fetch(`${baseUrl(env)}/public/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new PortalError(`The GST portal answered with something that is not JSON (HTTP ${res.status}).`, {
      code: 'PORTAL_BAD_RESPONSE',
      retryable: true,
    });
  }

  // An OTP challenge: the portal says so in the body, not with an error code.
  const wantsOtp = data?.action_token && !data?.authtoken;
  if (wantsOtp) {
    throw new PortalError('The GST portal asks for an OTP for this GSTIN.', {
      code: 'PORTAL_OTP_REQUIRED',
      retryable: false,
      details: { action_token: data.action_token },
    });
  }

  if (!data?.authtoken) {
    throw new PortalError(data?.message || data?.error_description || 'The GST portal did not give an auth token.', {
      code: data?.error_code || 'PORTAL_AUTH_FAILED',
      retryable: false,
    });
  }

  const session = {
    gstin,
    appKey,
    authtoken: data.authtoken,
    action_token: data.action_token || null,
    expiresAt: Date.now() + 30 * 60 * 1000,
  };
  tokenCache.set(cacheKey, session);
  return session;
}

/**
 * A call to the portal.
 *
 * The portal speaks two ways. The IRN e-invoice (and its cancel) take a
 * signed envelope: the body is { Data: base64(json), Sign: base64(sig) }.
 * The e-way bill takes plain JSON with the auth headers.
 */
async function portalCall(env, path, payload, { signed = false, auth = null, credential = null } = {}) {
  const cred = credential || credentials(env);
  const session = await authenticate(env, auth || {}, cred);
  const data = JSON.stringify(payload);

  const headers = {
    'Content-Type': 'application/json',
    gstin: session.gstin,
    app_key: session.appKey,
    authtoken: session.authtoken,
    action_token: session.action_token || '',
    tranid: crypto.randomUUID(),
  };

  const body = signed
    ? JSON.stringify({ Data: Buffer.from(data, 'utf8').toString('base64'), Sign: signPayload(data, cred) })
    : data;

  const res = await fetch(`${baseUrl(env)}${path}`, {
    method: 'POST',
    headers,
    body,
  });

  const text = await res.text();
  let answer;
  try {
    answer = JSON.parse(text);
  } catch {
    throw new PortalError(`The GST portal answered with something that is not JSON (HTTP ${res.status}).`, {
      code: 'PORTAL_BAD_RESPONSE',
      retryable: true,
    });
  }

  if (!res.ok || answer?.Status === 0 || answer?.success === false) {
    const message =
      answer?.Error?.ErrorMessage ||
      answer?.error_description ||
      answer?.message ||
      answer?.error?.message ||
      `The GST portal refused the request (HTTP ${res.status}).`;
    throw new PortalError(message, {
      code: answer?.Error?.ErrorCode || answer?.error_code || 'PORTAL_REJECTED',
      retryable: false,
      details: answer?.Warning || null,
    });
  }

  return answer;
}

/**
 * The IRN payload: our bill, in the portal's schema.
 *
 * The portal's IRN schema is grouped by rate: ValDtls.TaxGrpDetails carries
 * one row per rate with the taxable value and the tax split, and ItemList
 * carries the lines. The arithmetic is done in paise and converted at the
 * boundary, so no float ever holds a tax amount.
 */
export function buildIrnPayload(input) {
  const { seller, buyer, lines, invoiceNumber, invoiceDate, placeOfSupply } = input;

  const itemList = [];
  const groups = new Map();
  let taxablePaise = 0;
  let taxPaise = 0;

  lines.forEach((line, index) => {
    const qty = Number(line.quantity);
    const unitPaise = Math.round(Number(line.unit_price) * 100);
    const lineTaxablePaise = Math.round(qty * unitPaise);
    const rate = Number(line.gst_rate) || 0;

    // Within a state the tax is split in two; across it, it is IGST.
    const intraState = placeOfSupply === seller.state_code;
    const cgstPaise = intraState ? Math.round((lineTaxablePaise * rate) / 200) : 0;
    const sgstPaise = intraState ? Math.round((lineTaxablePaise * rate) / 200) : 0;
    const igstPaise = intraState ? 0 : Math.round((lineTaxablePaise * rate) / 100);
    const lineTaxPaise = cgstPaise + sgstPaise + igstPaise;

    taxablePaise += lineTaxablePaise;
    taxPaise += lineTaxPaise;

    const key = `${rate}:${intraState ? 'CSGST' : 'IGST'}`;
    const group = groups.get(key) || {
      TaxGrp: intraState ? 'CGST' : 'IGST',
      Rate: rate,
      TaxableAmt: 0,
      CgstAmt: 0,
      SgstAmt: 0,
      IgstAmt: 0,
    };
    group.TaxableAmt += lineTaxablePaise;
    group.CgstAmt += cgstPaise;
    group.SgstAmt += sgstPaise;
    group.IgstAmt += igstPaise;
    groups.set(key, group);

    itemList.push({
      No: index + 1,
      Item: {
        TxnDtls: {
          ItemDesc: line.item_name,
          HsnCd: line.hsn_code || undefined,
          Qty: qty,
          UnitQty: qty,
          Unit: line.unit || 'NOS',
          Rate: rupees(unitPaise),
          TotAmt: rupees(lineTaxablePaise),
          TaxableAmt: rupees(lineTaxablePaise),
          AssAmt: rupees(lineTaxablePaise),
          GstRate: rate,
          CgstAmt: rupees(cgstPaise),
          SgstAmt: rupees(sgstPaise),
          IgstAmt: rupees(igstPaise),
          TotTaxAmt: rupees(lineTaxPaise),
        },
      },
    });
  });

  const intraState = placeOfSupply === seller.state_code;
  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;
  for (const group of groups.values()) {
    cgstPaise += group.CgstAmt;
    sgstPaise += group.SgstAmt;
    igstPaise += group.IgstAmt;
  }

  return {
    Version: '1.05',
    Type: 'INV',
    TranDtls: {
      TaxSch: 'GST',
      RegRev: 'R',
      SupplyAttDtls: { Dtls: { Stcd: placeOfSupply } },
    },
    BuyerDtls: {
      Btin: buyer.gstin || undefined,
      LglNm: buyer.name,
      Addr1: buyer.address || undefined,
      Pstcd: buyer.pincode || undefined,
      Stcd: buyer.state_code || undefined,
      Ph: buyer.phone || undefined,
      Eml: buyer.email || undefined,
    },
    ValDtls: {
      InvVal: rupees(taxablePaise),
      TotInvVal: rupees(taxablePaise),
      TotTaxVal: rupees(taxPaise),
      AssVal: rupees(taxablePaise),
      CgstVal: rupees(cgstPaise),
      SgstVal: rupees(sgstPaise),
      IgstVal: rupees(igstPaise),
      TaxGrpDetails: [...groups.values()].map((g) => ({
        TaxGrp: g.TaxGrp,
        Rate: g.Rate,
        TaxableAmt: rupees(g.TaxableAmt),
        CgstAmt: rupees(g.CgstAmt),
        SgstAmt: rupees(g.SgstAmt),
        IgstAmt: rupees(g.IgstAmt),
      })),
    },
    ItemList: itemList,
    AmtDtls: {
      InvTotAmt: rupees(taxablePaise + taxPaise),
    },
    DocDtls: {
      DocTyp: 'INV',
      DocNo: invoiceNumber,
      DocDt: invoiceDate,
    },
    // The seller's own details. A registered GSTIN is required for an IRN;
    // an unregistered shop cannot get one, and the portal says so.
    ...(seller.gstin ? { SellerDtls: { LglNm: seller.name } } : {}),
  };
}

/** Ask the portal for an IRN. */
export async function requestEInvoice(env, input) {
  const cred = credentials(env, input.credentials);
  assertCredentialMatchesSeller(cred, input.seller);
  const payload = buildIrnPayload(input);
  // A GSTIN with an authorised signatory answers the first call with an OTP
  // challenge; the client sends the code (and the action token it was given)
  // back with the request.
  const auth = input.otp || input.action_token
    ? { otp: input.otp || null, actionToken: input.action_token || null }
    : null;
  const body = await portalCall(env, '/einvoice/irp/api/irp', payload, { signed: true, auth, credential: cred });
  const result = body?.Result || {};
  if (!result.Irn) {
    throw new PortalError('The GST portal accepted the request but returned no IRN.', {
      code: 'PORTAL_NO_IRN',
      retryable: true,
    });
  }
  return {
    irn: result.Irn,
    ack_no: result.AckNo || null,
    ack_date: result.AckDate || null,
    signed_qr_code: result.SignedQRCode || null,
    provider: 'nic',
  };
}

/** Cancel an IRN on the portal, with a reason. */
export async function cancelEInvoice(env, input) {
  const cred = credentials(env, input.credentials);
  const payload = { Irn: input.irn, Reason: input.reason };
  const body = await portalCall(env, '/einvoice/irp/api/cancel', payload, { signed: true, credential: cred });
  const result = body?.Result || {};
  return {
    irn: result.Irn || input.irn,
    cancel_date: result.CancelDate || null,
    cancel_ack_no: result.CancelAckNo || null,
    provider: 'nic',
  };
}

/**
 * Ask the portal for an e-way bill.
 *
 * The e-way bill carries the consignment: the goods, the vehicle, the
 * distance and the two addresses. The portal decides the validity window
 * from the distance and the mode.
 */
export async function requestEWaybill(env, input) {
  const cred = credentials(env, input.credentials);
  assertCredentialMatchesSeller(cred, input.seller);
  const { seller, buyer, transaction, vehicle, distance, document } = input;
  const payload = {
    Version: '1.03',
    TaxSch: 'GST',
    Stcd: seller.state_code,
    TxnDtls: {
      TaxSch: 'GST',
      RegRev: 'R',
      SupplyAttDtls: { Dtls: { Stcd: seller.state_code } },
    },
    BuyerDtls: {
      Btin: buyer.gstin || undefined,
      LglNm: buyer.name,
      Addr1: buyer.address || undefined,
      Pstcd: buyer.pincode || undefined,
      Stcd: buyer.state_code || undefined,
    },
    ValDtls: { AssVal: transaction.taxableValue, OthAmt: 0 },
    // The consignment must name the document it travels with.
    DocDtls: {
      DocTyp: 'INV',
      DocNo: document?.number || undefined,
      DocDt: document?.date || undefined,
    },
    ItemList: transaction.lines.map((line, index) => ({
      No: index + 1,
      Item: {
        TxnDtls: {
          ItemDesc: line.item_name,
          HsnCd: line.hsn_code || undefined,
          Qty: Number(line.quantity),
          UnitQty: Number(line.quantity),
          Unit: line.unit || 'NOS',
          Rate: Number(line.unit_price),
          TotAmt: Number(line.total_price),
          TaxableAmt: Number(line.taxable_value ?? line.total_price),
          AssAmt: Number(line.taxable_value ?? line.total_price),
          GstRate: Number(line.gst_rate) || 0,
        },
      },
    })),
    TransDtls: {
      TransMode: vehicle.transport_mode || '1',
      TransDist: Number(distance) || 0,
      TransNo: vehicle.vehicle_number || undefined,
      TransIn: vehicle.transporter_name || undefined,
    },
    ExpDtls: { ExpDtls: [] },
  };

  const body = await portalCall(env, '/ewaybill/api/v1.03/ewaybill/', payload, { credential: cred });
  const response = body?.response || {};
  if (!response.ewayBillNo) {
    throw new PortalError('The GST portal accepted the request but returned no e-way bill number.', {
      code: 'PORTAL_NO_EWB',
      retryable: true,
    });
  }
  return {
    ewaybill_number: response.ewayBillNo,
    valid_from: response.ewayBillDate || null,
    valid_until: response.validUpto || null,
    provider: 'nic',
  };
}

export const nicProvider = { requestEInvoice, cancelEInvoice, requestEWaybill };

/** The name this provider is registered under (the value of GST_PORTAL_PROVIDER). */
export const NIC_PROVIDER_NAME = 'nic';
