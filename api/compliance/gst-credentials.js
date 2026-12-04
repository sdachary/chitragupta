// The GST portal credential of one shop (KAN-148).
//
// The portal ties the GSTIN, the app key, the password and the signing
// certificate to ONE GSTIN, so a deployment-wide credential can only ever file
// for one shop. The provider used to read all four from the deployment
// environment (GST_PORTAL_*), which made it a single-shop install: a second
// shop's invoice would be signed with the first shop's certificate.
//
// The credentials therefore live per shop, in the database, encrypted at rest.
// This module is the one place that knows how to find them: the shop's own row
// for the GSTIN on the bill, or the deployment's own credential when the
// deployment *is* that shop.
//
// The signing certificate is not here: the owner decided (2026-12-04) that we
// never hold a customer's private signing key. It is supplied per filing and
// used for that call only.

import { decryptSecret } from '../utils/crypto.js';

/** A GSTIN is compared in upper case; the portal writes it that way. */
export const normaliseGstin = (gstin) => String(gstin || '').trim().toUpperCase();

/**
 * The credential to file this bill with, or null when there is none.
 *
 * The lookup is by (workspace, GSTIN) on purpose: a shop may hold several
 * registrations, and a credential belongs to the registration it was issued
 * for. The GSTIN on the bill decides which one is used - never the other way
 * round.
 *
 * @returns {Promise<{gstin: string, appKey: string, password: string,
 *   certificate?: string, certificatePassword?: string, source: string} | null>}
 */
export async function getPortalCredential(db, env, workspaceId, gstin) {
  const wanted = normaliseGstin(gstin);
  if (!wanted) return null;

  // The shop's own credential.
  const { data: row, error } = await db
    .from('workspace_gst_credentials')
    .select('gstin, app_key_enc, password_enc')
    .eq('workspace_id', workspaceId)
    .eq('gstin', wanted)
    .maybeSingle();
  if (error) throw error;
  if (row) {
    return {
      gstin: row.gstin,
      appKey: await decryptSecret(env, row.app_key_enc),
      password: await decryptSecret(env, row.password_enc),
      source: 'shop',
    };
  }

  // The deployment's own credential - but only for the deployment's own GSTIN.
  // This is the single-shop install: the deployment files for the shop it was
  // set up for, and for nobody else.
  const envGstin = normaliseGstin(env?.GST_PORTAL_GSTIN);
  if (envGstin && envGstin === wanted) {
    return {
      gstin: envGstin,
      appKey: env.GST_PORTAL_CLIENT_ID,
      password: env.GST_PORTAL_PASSWORD,
      certificate: env.GST_PORTAL_CERTIFICATE_BASE64 || null,
      certificatePassword: env.GST_PORTAL_CERTIFICATE_PASSWORD || null,
      source: 'deployment',
    };
  }

  return null;
}
