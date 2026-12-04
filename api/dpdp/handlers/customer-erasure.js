// KAN-137: a customer of the shop can be erased.
//
// The owner's erasure (KAN-135) handles the account holder. A customer has no
// account, so nothing could reach their name, phone, email, PAN or GSTIN in
// the ledger. The law wants both at once - the shop keeps the invoice (GST
// Act s.36, 72 months; Income-tax Act s.38(1)(a), 8 years) and the customer
// can be erased - so the invoice stays and the customer inside it becomes a
// tombstone.
//
// Two ways in, one way through:
//   * the customer asks (public, no account): the request is recorded and a
//     verification link goes to the address the shop already holds; the click
//     is the proof that the requester is the customer.
//   * the shop asks (authenticated, on the customer's behalf): the shop is the
//     data fiduciary, it verifies the customer however it likes, and the
//     record says who vouched.
//
// Both end in `chitragupta.process_customer_erasure`, which is one transaction.
//
// A name alone never identifies a customer - "Ramesh Kumar" is not an
// identity, and a shop has more than one of them. So a request needs an
// anchor: a phone number, an email address, a GSTIN or a PAN.
import { z } from 'zod';
import { getApiDb } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { sendEmail } from '../../utils/email.js';
import { appUrl, hash, newToken } from '../../utils/auth-local.js';

const ANCHOR_MESSAGE = 'A phone number, an email address, a GSTIN or a PAN is needed - a name alone does not identify a customer.';

const IdentifiersObject = z.object({
  name: z.string().trim().min(1).max(160).nullish(),
  phone: z.string().trim().min(6).max(20).nullish(),
  email: z.string().trim().email().max(160).nullish(),
  gstin: z.string().trim().min(2).max(20).nullish(),
  pan: z.string().trim().min(2).max(20).nullish(),
});

const IdentifiersSchema = IdentifiersObject.refine(
  (v) => Boolean(v.phone || v.email || v.gstin || v.pan),
  { message: ANCHOR_MESSAGE },
);

const ShopRequestSchema = IdentifiersObject.extend({
  // The shop confirms a request the customer already made.
  request_id: z.string().uuid().nullish(),
  // What the shop did to verify the customer ("spoke to them on 9812345678").
  note: z.string().trim().max(500).nullish(),
}).refine(
  (v) => Boolean(v.request_id || v.phone || v.email || v.gstin || v.pan),
  { message: ANCHOR_MESSAGE },
);

const identifiersOf = (body) => ({
  names: body.name ? [body.name] : [],
  phones: body.phone ? [body.phone] : [],
  emails: body.email ? [body.email] : [],
  gstins: body.gstin ? [body.gstin] : [],
  pans: body.pan ? [body.pan] : [],
});

// The hash is what the request keeps, so a shop can correlate a request with
// a customer without the request row holding the customer.
const fingerprint = (identifiers) =>
  hash(JSON.stringify([identifiers.names, identifiers.phones, identifiers.emails, identifiers.gstins, identifiers.pans]));

// The shop's name goes into an email, so it is escaped like any other
// untrusted value.
const HTML_ESCAPES = {
  '&': '&' + 'amp;',
  '<': '&' + 'lt;',
  '>': '&' + 'gt;',
  '"': '&' + 'quot;',
  "'": '&' + '#39;',
};
const escapeHtml = (value) => String(value ?? '').replace(/[<>&"']/g, (ch) => HTML_ESCAPES[ch]);

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

async function sendVerificationEmail(env, { to, token, workspaceName, expiresAt }) {
  const link = `${appUrl(env)}/api/v1/dpdp/customer-erasure/verify?token=${encodeURIComponent(token)}`;
  const when = new Date(expiresAt).toUTCString();
  return sendEmail(env, {
    to,
    subject: 'Confirm your request to erase your records',
    html: `<p>You asked us to erase the records we hold about you${workspaceName ? ` at <strong>${escapeHtml(workspaceName)}</strong>` : ''}.</p>
<p>Confirm the request and we remove your name, phone number, email address, PAN and GSTIN from the invoices and entries we hold. The invoice itself stays - the law requires the shop to keep it - with your details replaced by a tombstone.</p>
<p><a href="${escapeHtml(link)}">Confirm the erasure</a></p>
<p>The link works until ${escapeHtml(when)}. If you did not ask for this, ignore this email and nothing changes.</p>`,
    text: `You asked us to erase the records we hold about you. Confirm the request and we remove your name, phone number, email address, PAN and GSTIN from the invoices and entries we hold. The invoice itself stays - the law requires the shop to keep it - with your details replaced by a tombstone.\n\nConfirm: ${link}\n\nThe link works until ${when}. If you did not ask for this, ignore this email and nothing changes.`,
  });
}

// One request per shop. The identifiers are the ones the ledger resolved, so
// the sweep knows who the customer is without guessing again.
async function recordRequest(env, db, candidate, { source, verifiedByUserId = null, note = null } = {}) {
  const identifiers = {
    names: candidate.names ?? [],
    phones: candidate.phones ?? [],
    emails: candidate.emails ?? [],
    gstins: candidate.gstins ?? [],
    pans: candidate.pans ?? [],
  };

  // The customer proves who they are with a link that goes to an address the
  // shop already holds. The shop's own route needs no link - the shop is the
  // one vouching.
  const token = source === 'customer' ? newToken(32) : null;
  const expiresAt = token ? new Date(Date.now() + VERIFICATION_TTL_MS).toISOString() : null;
  const now = new Date().toISOString();

  const { data: request, error } = await db
    .from('customer_erasure_requests')
    .insert({
      workspace_id: candidate.workspace_id,
      status: verifiedByUserId ? 'verified' : 'pending',
      source,
      identifiers,
      verification_token_hash: token ? await hash(token) : null,
      verification_expires_at: expiresAt,
      verified_at: verifiedByUserId ? now : null,
      verified_by_user_id: verifiedByUserId,
      metadata: {
        identifiers_sha256: await fingerprint(identifiers),
        method: verifiedByUserId ? 'shop_attested' : 'email_link',
        ...(note ? { note } : {}),
      },
    })
    .select()
    .single();
  if (error) throw error;

  const to = identifiers.emails[0];
  if (to && token) {
    await sendVerificationEmail(env, { to, token, workspaceName: candidate.workspace_name, expiresAt });
  }

  return request;
}

// The customer asks. The answer is the same whether or not we hold anything:
// "we hold records for you" is a way of finding out who shops where.
export async function requestCustomerErasureHandler(c) {
  try {
    const body = IdentifiersSchema.parse(await c.req.json().catch(() => ({})));
    const db = getApiDb(c.env);

    const { data, error } = await db.rpc('customer_erasure_candidates', {
      p_identifiers: identifiersOf(body),
      p_workspace_id: null,
    });
    if (error) throw error;

    for (const candidate of data?.workspaces ?? []) {
      await recordRequest(c.env, db, candidate, { source: 'customer' });
    }

    return c.json({
      success: true,
      message: 'If we hold records for you, a verification link is on its way to the address we hold. The shop keeps the invoice; your name, phone number, email address, PAN and GSTIN are removed from it.',
    }, 202);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

// The customer clicks the link. The token proves they are the customer: it
// went to an address the shop holds, and only they can read it.
export async function verifyCustomerErasureHandler(c) {
  try {
    const token = c.req.query('token');
    if (!token) return errorResponse(c, 'INVALID_INPUT', { message: 'Missing token' });

    const db = getApiDb(c.env);
    const tokenHash = await hash(token);

    const { data: request, error: lookupError } = await db
      .from('customer_erasure_requests')
      .select('id')
      .eq('verification_token_hash', tokenHash)
      .maybeSingle();
    if (lookupError) throw lookupError;

    // A token that never existed, one that expired and one that was used
    // twice get the same answer: a link that was used must not tell the
    // holder that it was.
    const generic = {
      success: true,
      message: 'If the request was found and is still valid, your details have been removed.',
    };
    if (!request) return c.json(generic);

    const { data: result, error: rpcError } = await db.rpc('process_customer_erasure', {
      p_request_id: request.id,
      p_token_hash: tokenHash,
    });
    if (rpcError) throw rpcError;
    if (!result?.ok) return c.json(generic);

    return c.json({
      success: true,
      message: 'Your details have been removed. The invoice stays - the law requires the shop to keep it - with your name, phone number, email address, PAN and GSTIN replaced by a tombstone.',
    });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

// The shop's route: either it confirms a request the customer already made,
// or it records an erasure it verified itself.
export async function createCustomerErasureHandler(c) {
  try {
    const orgId = c.get('organizationId');
    if (!orgId) return errorResponse(c, 'INVALID_INPUT', { message: 'Organization ID required' });
    const user = c.get('user');
    const body = ShopRequestSchema.parse(await c.req.json().catch(() => ({})));
    const db = getApiDb(c.env);
    const now = new Date().toISOString();

    if (body.request_id) {
      const { data: existing, error } = await db
        .from('customer_erasure_requests')
        .select('id, status, workspace_id')
        .eq('id', body.request_id)
        .maybeSingle();
      if (error) throw error;
      if (!existing || existing.workspace_id !== orgId) {
        return errorResponse(c, 'NOT_FOUND', { message: 'No such erasure request' });
      }
      if (existing.status !== 'pending') {
        return errorResponse(c, 'DUPLICATE_ENTRY', { message: `The request is already ${existing.status}` });
      }

      const { error: updateError } = await db
        .from('customer_erasure_requests')
        .update({
          status: 'verified',
          verified_at: now,
          verified_by_user_id: user?.userId ?? null,
          updated_at: now,
          metadata: { method: 'shop_attested', ...(body.note ? { note: body.note } : {}) },
        })
        .eq('id', existing.id);
      if (updateError) throw updateError;

      const { data: result, error: rpcError } = await db.rpc('process_customer_erasure', {
        p_request_id: existing.id,
      });
      if (rpcError) throw rpcError;
      if (!result?.ok) return errorResponse(c, 'INTERNAL_ERROR', { message: 'The erasure could not be completed' });

      return c.json({ success: true, data: result });
    }

    const { data, error } = await db.rpc('customer_erasure_candidates', {
      p_identifiers: identifiersOf(body),
      p_workspace_id: orgId,
    });
    if (error) throw error;

    const candidate = (data?.workspaces ?? [])[0];
    if (!candidate) {
      return errorResponse(c, 'NOT_FOUND', { message: 'This shop holds no records for that customer' });
    }

    const request = await recordRequest(c.env, db, candidate, {
      source: 'shop',
      verifiedByUserId: user?.userId ?? null,
      note: body.note,
    });

    const { data: result, error: rpcError } = await db.rpc('process_customer_erasure', {
      p_request_id: request.id,
    });
    if (rpcError) throw rpcError;
    if (!result?.ok) return errorResponse(c, 'INTERNAL_ERROR', { message: 'The erasure could not be completed' });

    return c.json({ success: true, data: result });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

// The shop's own record: what was asked, how it was verified, and what was
// anonymised.
export async function listCustomerErasureRequestsHandler(c) {
  try {
    const orgId = c.get('organizationId');
    if (!orgId) return errorResponse(c, 'INVALID_INPUT', { message: 'Organization ID required' });
    const db = getApiDb(c.env);

    const { data, error } = await db
      .from('customer_erasure_requests')
      .select('id, status, source, created_at, verified_at, completed_at, metadata, identifiers')
      .eq('workspace_id', orgId)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw error;

    return c.json({ success: true, data: { requests: data || [] } });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
