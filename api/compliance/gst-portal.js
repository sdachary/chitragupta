// The GST portal client.
//
// One seam, three operations: ask for an IRN, cancel an IRN, ask for an
// e-way bill. Which portal is behind the seam is a deployment choice
// (GST_PORTAL_PROVIDER), not something the callers know about — the official
// GST API and a commercial aggregator speak different HTTP, but the answer
// the API needs is the same: an IRN, an ack number, a signed QR, or an
// e-way bill number with its validity.
//
// Without a provider configured the portal is NOT connected. The API then
// records the request and says so. It never invents an IRN: a made-up IRN is
// a merchant filing against a number that does not exist.
//
// ponytail: the registry is a Map, not a framework. One provider is one
// entry; a second one is another line. Replace it with a switch if the
// providers ever need to share code.

import { PortalError } from './portal-error.js';
import { nicProvider, NIC_PROVIDER_NAME } from './gst-providers/nic.js';

export { PortalError };

const providers = new Map();

// The providers that ship with the app. The deployment chooses one by name
// (GST_PORTAL_PROVIDER); the official GST API (NIC/IRP) is the default one.
registerProvider(NIC_PROVIDER_NAME, nicProvider);

/**
 * Register a portal provider under a name — the value of GST_PORTAL_PROVIDER.
 *
 * @param {string} name
 * @param {{requestEInvoice: Function, cancelEInvoice: Function, requestEWaybill: Function}} provider
 */
export function registerProvider(name, provider) {
  providers.set(name, provider);
}

/** The provider this deployment is configured to use, or null. */
export function providerFor(env) {
  const name = env?.GST_PORTAL_PROVIDER;
  if (!name) return null;
  return providers.get(name) || null;
}

/** Is there a portal to talk to? */
export function portalConnected(env) {
  return !!providerFor(env);
}

function requireProvider(env) {
  const provider = providerFor(env);
  if (!provider) {
    throw new PortalError('The GST portal is not connected.', { code: 'PORTAL_NOT_CONNECTED' });
  }
  return provider;
}

/**
 * Ask the portal for an IRN.
 *
 * @returns {Promise<{irn: string, ack_no?: string, ack_date?: string, signed_qr_code?: string, provider?: string}>}
 */
export async function requestEInvoice(env, input) {
  return requireProvider(env).requestEInvoice(env, input);
}

/**
 * Cancel an IRN on the portal.
 *
 * @returns {Promise<{irn: string, cancel_date?: string, provider?: string}>}
 */
export async function cancelEInvoice(env, input) {
  return requireProvider(env).cancelEInvoice(env, input);
}

/**
 * Ask the portal for an e-way bill.
 *
 * @returns {Promise<{ewaybill_number: string, valid_from?: string, valid_until?: string, provider?: string}>}
 */
export async function requestEWaybill(env, input) {
  return requireProvider(env).requestEWaybill(env, input);
}
