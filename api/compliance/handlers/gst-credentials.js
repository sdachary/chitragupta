// The GST portal credentials of a shop (KAN-148).
//
// The merchant's portal app key and password, stored per shop and per GSTIN,
// encrypted at rest. The signing certificate is deliberately not here: the
// owner decided we never hold a customer's private signing key, so it is
// supplied per filing and written nowhere.
//
// What comes back from these routes is metadata only. A secret that is
// stored is a secret that can be read back by anything that can read the
// table, and the merchant does not need to read it back - they know it.

import { z } from 'zod';
import { getApiDb } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';
import { encryptSecret } from '../../utils/crypto.js';
import { normaliseGstin } from '../gst-credentials.js';

// The portal's app key and password. The app key is the client id the GST
// portal issued for the app; the password is the one the taxpayer set.
const CredentialSchema = z.object({
  app_key: z.string().trim().min(4).max(256),
  password: z.string().min(1).max(256),
});

// A GSTIN is 15 characters: 2 digits of state, 5 letters, 4 digits, 1 letter,
// 1 digit, Z, and one more character.
const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;

function gstinFromPath(c) {
  const gstin = normaliseGstin(c.req.param('gstin'));
  if (!GSTIN_PATTERN.test(gstin)) {
    return { error: `A GSTIN is 15 characters, like 29ABCDE1234F1Z5.` };
  }
  return { gstin };
}

/** The shop's credentials: which GSTINs have one, and when it was last changed. */
export async function listGstCredentialsHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const db = getApiDb(c.env);

    const { data, error } = await db
      .from('workspace_gst_credentials')
      .select('gstin, created_at, updated_at')
      .eq('workspace_id', orgId)
      .order('gstin');
    if (error) throw error;

    return c.json({
      credentials: (data || []).map((row) => ({
        gstin: row.gstin,
        updated_at: row.updated_at,
        // The app key and the password are never sent back. A merchant who
        // has forgotten them asks the GST portal for a new one.
        has_credentials: true,
      })),
    });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

/** Store or rotate the credential of one GSTIN. */
export async function putGstCredentialHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const { gstin, error: gstinError } = gstinFromPath(c);
    if (gstinError) return errorResponse(c, 'VALIDATION_FAILED', { message: gstinError });

    const raw = await c.req.json().catch(() => ({}));
    // The signing certificate is never stored (the owner's call, 2026-12-04).
    // Saying so is better than quietly dropping it: the merchant pasted a
    // private key and deserves to know where it goes instead.
    if (raw && typeof raw === 'object' && 'certificate' in raw) {
      return errorResponse(c, 'VALIDATION_FAILED', {
        message: 'The signing certificate is never stored. Paste it with the filing instead - it is used for that call and written nowhere.',
      });
    }

    const body = CredentialSchema.parse(raw);
    const db = getApiDb(c.env);

    // Encrypted before they touch the database. The key stays in the
    // environment; the row holds ciphertext.
    const appKeyEnc = await encryptSecret(c.env, body.app_key);
    const passwordEnc = await encryptSecret(c.env, body.password);
    const now = new Date().toISOString();

    const { data, error } = await db
      .from('workspace_gst_credentials')
      .upsert(
        { workspace_id: orgId, gstin, app_key_enc: appKeyEnc, password_enc: passwordEnc, updated_at: now },
        { onConflict: 'workspace_id,gstin' },
      )
      .select('gstin, created_at, updated_at')
      .single();
    if (error) throw error;

    // The audit says that a credential changed, never what it is.
    try {
      await logAudit(c, 'upsert', 'gst_credentials', orgId, null, { gstin });
    } catch { /* best-effort audit */ }

    return c.json({
      credential: { gstin: data.gstin, updated_at: data.updated_at, has_credentials: true },
      message: 'The portal credentials are stored. They are encrypted, and they are never sent back.',
    });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    // A missing master key is a configuration error, not a bad request.
    if (String(e.message || '').startsWith('CONFIG_ERROR:')) {
      return errorResponse(c, 'CONFIG_ERROR', { message: e.message, status: 503 });
    }
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

/** Revoke the credential of one GSTIN. */
export async function deleteGstCredentialHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const { gstin, error: gstinError } = gstinFromPath(c);
    if (gstinError) return errorResponse(c, 'VALIDATION_FAILED', { message: gstinError });
    const db = getApiDb(c.env);

    const { error } = await db
      .from('workspace_gst_credentials')
      .delete()
      .eq('workspace_id', orgId)
      .eq('gstin', gstin);
    if (error) throw error;

    try {
      await logAudit(c, 'delete', 'gst_credentials', orgId, null, { gstin });
    } catch { /* best-effort audit */ }

    return c.json({ revoked: true, gstin });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
