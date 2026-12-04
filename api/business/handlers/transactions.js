import { z } from 'zod';
import { getApiDb } from '../../utils/supabase.js';
import { CacheService } from '../../utils/cache-service.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';
import { TransactionSchema } from "../../utils/schemas.js";
import { toPaise } from '../../utils/crypto.js';
import { updateDynamicOwnership } from '../../utils/ownership.js';
import { checkBudgetsAfterTransaction } from '../../utils/budgets.js';
import {
  PortalError,
  cancelEInvoice,
  portalConnected,
  requestEInvoice,
  requestEWaybill,
} from '../../compliance/gst-portal.js';
import { getPortalCredential } from '../../compliance/gst-credentials.js';
import { resolveCustomerId, resolveCustomerIds } from '../../utils/customer.js';

// The stock movements a purchase implies (KAN-130).
//
// A line that names a stock item explicitly is used as it is. A line with
// only a name is matched against the shop's stock items, and only when the
// match is unique — two rows called "Shirt" are ambiguous, and moving the
// wrong one is worse than moving none.
//
// ponytail: name matching cannot tell "Shirt" from "shirt" and skips an
// ambiguous name. Replace it with a stock picker on the purchase page (the
// billing page has one) when that flow is next touched.
async function purchaseStockMovements(orgId, items, transactionId, db) {
  const unnamed = items.filter((i) => !i.stock_id);

  let byName = new Map();
  if (unnamed.length > 0) {
    const { data: stock } = await db.from('stock').select('id, item_name').eq('workspace_id', orgId);
    const groups = new Map();
    for (const row of stock || []) {
      const key = String(row.item_name || '').trim().toLowerCase();
      if (!key) continue;
      groups.set(key, [...(groups.get(key) || []), row.id]);
    }
    byName = groups;
  }

  const movements = [];
  for (const item of items) {
    let stockId = item.stock_id || null;
    if (!stockId) {
      const key = String(item.item_name || '').trim().toLowerCase();
      const matches = byName.get(key) || [];
      if (matches.length !== 1) continue; // no match, or an ambiguous one
      stockId = matches[0];
    }
    movements.push({
      stock_id: stockId,
      variant_id: item.variant_id || null,
      batch_id: item.batch_id || null,
      quantity_delta: Number(item.quantity),
      unit_cost_paise: item.purchase_price != null ? Math.round(item.purchase_price * 100) : null,
      reason: 'purchase',
      transaction_id: transactionId,
    });
  }
  return movements;
}

export async function getTransactionsHandler(c) {
  const orgId = c.get('organizationId');
  const page = parseInt(c.req.query('page') || '1');
  // Clients send pageSize; accept it as an alias, capped like limit.
  const limit = Math.min(parseInt(c.req.query('limit') || c.req.query('pageSize') || '50'), 200);
  const offset = (page - 1) * limit;
  const type = c.req.query('type');
  const partnerId = c.req.query('partner_id');
  const startDate = c.req.query('start_date');
  const endDate = c.req.query('end_date');
  const search = c.req.query('search');
  const include = (c.req.query('include') || '').split(',').map((s) => s.trim());
  const db = getApiDb(c.env);
  const cacheKey = `txns:${orgId}:${page}:${limit}:${type || ''}:${partnerId || ''}:${startDate || ''}:${endDate || ''}:${search || ''}:${include.join(',')}`;

  const cached = await CacheService.get(c, cacheKey);
  if (cached) return c.json(cached);

  let query = db.from('transactions').select('*, partner:partner_id(id, member_name), service:service_id(id, name)', { count: 'exact' }).eq('workspace_id', orgId).is('deleted_at', null).order('created_at', { ascending: false }).range(offset, offset + limit - 1);

  if (type) query = query.eq('type', type);
  if (partnerId) query = query.eq('partner_id', partnerId);
  if (startDate) query = query.gte('created_at', startDate);
  if (endDate) query = query.lte('created_at', endDate);
  if (search) query = query.ilike('description', `%${search}%`);

  const { data, error, count } = await query;
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

  const result = { transactions: data || [], pagination: { page, limit, total: count || 0, totalPages: Math.ceil((count || 0) / limit) } };

  // The documents behind a ledger entry: the bill (its number and its lines),
  // the e-invoice request and the e-way bill. One flag, three reads — the
  // reports page needs all three and the ledger rows carry none of them.
  if (include.includes('documents')) {
    const [{ data: invoices }, { data: einvoices }, { data: ewaybills }] = await Promise.all([
      db.from('invoices').select('*').eq('workspace_id', orgId),
      db.from('einvoices').select('*').eq('workspace_id', orgId),
      db.from('ewaybills').select('*').eq('workspace_id', orgId),
    ]);
    const invoiceBy = new Map();
    for (const inv of invoices || []) {
      for (const txnId of inv.transaction_ids || []) invoiceBy.set(txnId, inv);
    }
    const einvoiceBy = new Map((einvoices || []).map((e) => [e.transaction_id, e]));
    const ewaybillBy = new Map((ewaybills || []).map((e) => [e.transaction_id, e]));
    result.transactions = result.transactions.map((t) => ({
      ...t,
      invoice: invoiceBy.get(t.id) || null,
      einvoice: einvoiceBy.get(t.id) || null,
      ewaybill: ewaybillBy.get(t.id) || null,
    }));
  }

  await CacheService.set(c, cacheKey, result, 30);
  return c.json(result);
}

export async function getTransactionHandler(c) {
  const orgId = c.get('organizationId');
  const txnId = c.req.param('txnId');
  const db = getApiDb(c.env);
  const { data, error } = await db.from('transactions').select('*, partner:partner_id(id, member_name), service:service_id(id, name)').eq('id', txnId).eq('workspace_id', orgId).is('deleted_at', null).single();
  if (error || !data) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });

  // The invoice document behind this ledger entry — its number and its lines.
  // Without it the invoice screen has no number to print (the ledger row has
  // no invoice_number column; the number lives on `invoices`).
  const { data: invoices } = await db
    .from('invoices')
    .select('*')
    .eq('workspace_id', orgId)
    .contains('transaction_ids', [txnId])
    .limit(1);

  return c.json({ ...data, invoice: invoices?.[0] || null });
}

export async function createTransactionHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    const parsed = TransactionSchema.parse(body);
    const db = getApiDb(c.env);

    const amountPaise = parsed.amount_paise || toPaise(parsed.amount);

    // The customer id comes from the browser: it is checked against the shop
    // before it is stored, because a ledger entry must not point at another
    // shop's customer.
    const { customerId, invalid } = await resolveCustomerId(db, orgId, parsed.customer_id);
    if (invalid) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'That customer is not in this shop.' });
    }

    const txnData = {
      workspace_id: orgId,
      type: parsed.type,
      amount: parsed.amount,
      amount_paise: amountPaise,
      description: parsed.description || '',
      partner_id: parsed.partner_id || null,
      service_id: parsed.service_id || null,
      expense_borne_by: parsed.expense_borne_by || null,
      amount_received_by: parsed.amount_received_by || null,
      revenue_amount: parsed.revenue_amount || null,
      cost_amount: parsed.cost_amount || null,
      customer_name: parsed.customer_name || null,
      customer_id: customerId,
      hsn_sac_code: parsed.hsn_sac_code || null,
      gst_rate: parsed.gst_rate ?? null,
      cgst_amount: parsed.cgst_amount ?? null,
      sgst_amount: parsed.sgst_amount ?? null,
      igst_amount: parsed.igst_amount ?? null,
      invoice_type: parsed.invoice_type || null,
      place_of_supply: parsed.place_of_supply || null,
    };

    const { data, error } = await db.from('transactions').insert(txnData).select('*, partner:partner_id(id, member_name), service:service_id(id, name)').single();
    if (error) throw error;

    // A purchase increments the shelf (KAN-130).
    if (parsed.type === 'expense' && parsed.items?.length) {
      const movements = await purchaseStockMovements(orgId, parsed.items, data.id, db);
      if (movements.length > 0) {
        const { error: moveErr } = await db.rpc('apply_stock_movements', {
          p_workspace_id: orgId,
          p_movements: movements,
        });
        if (moveErr) {
          // The purchase is recorded but the shelf did not move: that is a
          // disagreement between two ledgers, so the purchase is undone.
          await db.from('transactions').delete().eq('id', data.id);
          throw new Error(`Could not move the stock for this purchase: ${moveErr.message}`);
        }
      }
    }

    await logAudit(c, 'create', 'transaction', data.id, null, txnData);
    if (parsed.type !== 'settlement') {
      await checkBudgetsAfterTransaction(orgId, parsed.type, parsed.amount || parsed.revenue_amount || 0, parsed.partner_id, db).catch(() => {});
    }

    await updateDynamicOwnership(orgId, db).catch(() => {});
    return c.json(data, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function updateTransactionHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const txnId = c.req.param('txnId');
    const body = await c.req.json();
    const db = getApiDb(c.env);

    const updateData = { ...body, updated_at: new Date().toISOString() };
    if (body.amount !== undefined) {
      updateData.amount_paise = toPaise(body.amount);
    }

    const { data: old } = await db.from('transactions').select('*').eq('id', txnId).single();
    const { data, error } = await db.from('transactions').update(updateData).eq('id', txnId).eq('workspace_id', orgId).select('*, partner:partner_id(id, member_name), service:service_id(id, name)').single();
    if (error) throw error;

    await logAudit(c, 'update', 'transaction', txnId, old, data);
    return c.json(data);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function deleteTransactionHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const txnId = c.req.param('txnId');
    const db = getApiDb(c.env);

    const { data: old } = await db.from('transactions').select('*').eq('id', txnId).single();
    const { data, error } = await db.from('transactions').update({ deleted_at: new Date().toISOString(), deleted_by: c.get('user').userId }).eq('id', txnId).eq('workspace_id', orgId).select().single();
    if (error) throw error;

    await logAudit(c, 'delete', 'transaction', txnId, old, data);
    return c.json({ success: true });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function restoreTransactionHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const txnId = c.req.param('txnId');
    const db = getApiDb(c.env);

    const { data, error } = await db.from('transactions').update({ deleted_at: null, deleted_by: null, updated_at: new Date().toISOString() }).eq('id', txnId).eq('workspace_id', orgId).select().single();
    if (error) throw error;

    await logAudit(c, 'restore', 'transaction', txnId);
    return c.json(data);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function batchTransactionsHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    const { transactions } = body;
    if (!Array.isArray(transactions) || transactions.length === 0) return errorResponse(c, 'INVALID_INPUT', { message: 'transactions array required' });

    const db = getApiDb(c.env);

    // The customer ids come from the browser: they are checked against the
    // shop in one query, because a ledger entry must not point at another
    // shop's customer.
    const { ids: customerIds, invalid } = await resolveCustomerIds(
      db,
      orgId,
      transactions.map((t) => t.customer_id),
    );
    if (invalid) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'That customer is not in this shop.' });
    }

    const enriched = transactions.map(t => ({
      workspace_id: orgId,
      type: t.type,
      amount: Number(t.amount),
      amount_paise: toPaise(Number(t.amount)),
      description: t.description || '',
      partner_id: t.partner_id || null,
      service_id: t.service_id || null,
      hsn_sac_code: t.hsn_sac_code || null,
      gst_rate: t.gst_rate ?? null,
      cgst_amount: t.cgst_amount ?? null,
      sgst_amount: t.sgst_amount ?? null,
      igst_amount: t.igst_amount ?? null,
      invoice_type: t.invoice_type || null,
      place_of_supply: t.place_of_supply || null,
      customer_name: t.customer_name || null,
      customer_id: t.customer_id && customerIds.has(t.customer_id) ? t.customer_id : null,
    }));

    const { data, error } = await db.from('transactions').insert(enriched).select();
    if (error) throw error;

    await logAudit(c, 'batch_create', 'transaction', null, null, { count: enriched.length });
    return c.json({ transactions: data, count: data?.length || 0 }, 201);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

// The e-invoice request and the e-way bill (KAN-131).
//
// Both are a round trip to the GST portal, and both used to stop halfway:
// the e-invoice recorded a request and returned, and the e-way bill wrote a
// number that no portal had issued (EWB-<timestamp>) into a column that does
// not exist (valid_from), so it failed outright.
//
// The rules now:
//   * the number comes from the portal, never from us — an e-invoice without
//     an IRN and an e-way bill without a number say so;
//   * a failure never looks like a success: the IRN stays empty, the reason
//     sits on the row, and the row stays retryable;
//   * the request row is created once per invoice, so a retry updates it
//     instead of leaving a second 'requested' row that never resolves.

// The bill behind a ledger entry.
//
// A transaction is the ledger entry and an invoice is the document; the bill
// (POST /invoices) writes both and links them through `invoices.transaction_ids`.
// The e-invoice request must carry the invoice's real number — the old
// handler invented one (INV-<timestamp>), and an e-invoice with a made-up
// number cannot be matched to the invoice it claims to be.
//
// The error comes back with the answer: a query that names a column the
// table does not have fails, and a failed lookup must not look like "this
// invoice has no number" (the lesson of KAN-132).
async function findInvoiceForTransaction(db, orgId, txnId) {
  const { data, error } = await db
    .from('invoices')
    .select('id, invoice_number, created_at, customer_name, items, total')
    .eq('workspace_id', orgId)
    .contains('transaction_ids', [txnId])
    .limit(1);
  return { invoice: data?.[0] || null, error };
}

// The portal's answer, or the reason it did not give one.
//
// A PortalError carries `retryable`: a timeout can be tried again, a
// rejected invoice cannot. The caller stores the reason on the row and
// leaves the IRN empty.
function portalFailure(e) {
  return {
    message: e?.message || 'The GST portal did not answer.',
    code: e?.code || 'PORTAL_ERROR',
    retryable: e?.retryable !== false,
    // What the portal said in detail — an OTP challenge carries the action
    // token the client has to send back.
    details: e?.details || null,
  };
}

// The state code of a GSTIN.
//
// The first two digits of a GSTIN are the state code of the registration
// (29 = Karnataka), which is how the place of supply is known for a
// B2B invoice — the portal needs it to split the tax into CGST+SGST or
// IGST.
const stateCodeOf = (gstin) => {
  const m = /^(\d{2})[A-Z]{5}/.exec(String(gstin || '').toUpperCase());
  return m ? m[1] : null;
};

// What the portal needs to know about this bill: who sells it, who buys it,
// what is on it.
//
// This is the semantic shape — the provider renders it in its own wire
// format (the official API's IRN schema, an aggregator's JSON), so this
// handler does not know what a portal looks like.
async function portalContext(db, orgId, transaction, invoice, body) {
  const { data: config } = await db
    .from('workspace_gst_config')
    .select('gstin, business_name, address, state_code')
    .eq('workspace_id', orgId)
    .limit(1);

  const seller = config?.[0] || {};
  const buyerGstin = body.buyer_gstin || transaction.customer_gstin || null;
  const buyerState = stateCodeOf(buyerGstin) || seller.state_code || null;

  const lines = Array.isArray(invoice?.items) && invoice.items.length
    ? invoice.items
    : Array.isArray(body.items) && body.items.length
      ? body.items
      : [];

  return {
    seller: {
      gstin: seller.gstin || null,
      name: seller.business_name || null,
      address: seller.address || null,
      state_code: seller.state_code || null,
    },
    buyer: {
      gstin: buyerGstin,
      name: body.buyer_name || invoice?.customer_name || transaction.customer_name || null,
      address: body.buyer_address || null,
      state_code: buyerState,
      phone: body.customer_phone || transaction.customer_phone || null,
      email: invoice?.customer_email || null,
    },
    // The place of supply is where the buyer is; without a buyer GSTIN it
    // is the seller's own state.
    placeOfSupply: buyerState || seller.state_code || null,
    invoiceNumber: invoice?.invoice_number || body.invoice_number || null,
    invoiceDate: invoice?.created_at?.slice(0, 10) || transaction.created_at?.slice(0, 10) || null,
    lines,
    // The taxable value of the bill, in paise (the project rule), for the
    // e-way bill's value details.
    taxableValuePaise: Math.round(Number(invoice?.subtotal_paise ?? invoice?.total_paise ?? 0)),
  };
}

/**
 * The GST portal credential this shop files with (KAN-148).
 *
 * The credential belongs to a shop and to a GSTIN: the portal ties the GSTIN,
 * the app key, the password and the signing certificate to one registration.
 * A shop that has none cannot file, and the deployment's own credential is
 * for the deployment's own GSTIN - using it for another shop's bill is the
 * failure KAN-148 exists to stop.
 */
async function sellerGstin(db, orgId) {
  const { data } = await db
    .from('workspace_gst_config')
    .select('gstin')
    .eq('workspace_id', orgId)
    .limit(1);
  return data?.[0]?.gstin || null;
}

/**
 * The signing certificate, supplied with the filing.
 *
 * It is never stored: the owner decided we do not hold a customer's private
 * signing key. It is used for this one call and written nowhere - not to the
 * request row, not to the audit log.
 */
function withFilingCertificate(body, credential) {
  return {
    ...credential,
    certificate: body.certificate || credential.certificate || null,
    certificatePassword: body.certificate_password || credential.certificatePassword || null,
  };
}

export async function createEInvoiceHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const txnId = c.req.param('txn_id');
    const body = await c.req.json().catch(() => ({}));
    const db = getApiDb(c.env);

    const { data: transaction } = await db.from('transactions').select('*').eq('id', txnId).eq('workspace_id', orgId).single();
    if (!transaction) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });

    const { invoice, error: invoiceError } = await findInvoiceForTransaction(db, orgId, txnId);
    if (invoiceError) return errorResponse(c, 'INTERNAL_ERROR', { message: invoiceError.message });

    // One request row per invoice. A retry updates it.
    const { data: existing } = await db
      .from('einvoices')
      .select('*')
      .eq('workspace_id', orgId)
      .eq('transaction_id', txnId)
      .limit(1);
    const prior = existing?.[0] || null;

    // An invoice has one IRN. Asking again for an invoice that already has
    // one returns what it has; a cancelled IRN is burnt with its invoice
    // number and cannot be re-issued.
    if (prior?.irn && prior.status !== 'cancelled') {
      return c.json({ ...prior, portal_connected: portalConnected(c.env) });
    }
    if (prior?.status === 'cancelled' && prior.irn) {
      return errorResponse(c, 'DUPLICATE_ENTRY', {
        message: 'This invoice’s IRN was cancelled. A cancelled IRN cannot be re-used for the same invoice number.',
      });
    }

    const fields = {
      transaction_id: txnId,
      workspace_id: orgId,
      invoice_number: body.invoice_number || invoice?.invoice_number || null,
      // The bill has no invoice_date column; the date it was created is the
      // invoice's date.
      invoice_date: body.invoice_date || invoice?.created_at?.slice(0, 10) || transaction.created_at?.slice(0, 10) || new Date().toISOString().split('T')[0],
      buyer_gstin: body.buyer_gstin ?? transaction.customer_gstin ?? null,
      buyer_name: body.buyer_name || invoice?.customer_name || transaction.customer_name || null,
      buyer_address: body.buyer_address || null,
      items: body.items || invoice?.items || [],
      total_value: body.total_value ?? invoice?.total ?? transaction.amount,
    };

    // What the portal needs to know about this bill. It is gathered whether
    // or not a portal is connected, so the context is ready the moment one
    // is — and so a missing GST config is visible in the error, not in a
    // silent empty IRN.
    const context = await portalContext(db, orgId, transaction, invoice, body);

    const request = {
      ...fields,
      status: 'requested',
      attempts: (prior?.attempts || 0) + 1,
      last_error: null,
      provider: null,
      irn: null,
      ack_no: null,
      ack_date: null,
      signed_qr_code: null,
    };

    let row;
    if (prior) {
      const { data, error } = await db.from('einvoices').update(request).eq('id', prior.id).select().single();
      if (error) throw error;
      row = data;
    } else {
      const { data, error } = await db.from('einvoices').insert(request).select().single();
      if (error) throw error;
      row = data;
    }

    await logAudit(c, 'create', 'transaction', txnId, null, { einvoice: row.id, invoice_number: row.invoice_number });

    // Without a portal the request stays 'requested': the record of the
    // attempt exists, and nothing pretends an IRN was issued. The response
    // says so in three ways — portal_connected is false, the IRN is empty,
    // and the status is 'requested', not 'generated'.
    if (!portalConnected(c.env)) {
      return c.json({
        ...row,
        portal_connected: false,
        message: 'The request has been recorded. The GST portal is not connected, so no IRN has been issued.',
      }, 201);
    }

    try {
      // The credential is this shop's, for the GSTIN on this bill. A shop
      // without one gets a clear answer, not a filing signed with somebody
      // else's certificate.
      const credential = await getPortalCredential(db, c.env, orgId, context.seller.gstin);
      if (!credential) {
        return errorResponse(c, 'PORTAL_CREDENTIAL_MISSING', {
          message: context.seller.gstin
            ? `This shop has no GST portal credential for ${context.seller.gstin}. Add it in settings and ask again.`
            : 'Set your GSTIN in settings, then add the GST portal credentials for it.',
        });
      }

      // A GSTIN with an authorised signatory answers the first call with an
      // OTP challenge; the client sends the code (and the action token it was
      // given) back with the request.
      const result = await requestEInvoice(c.env, {
        ...context,
        credentials: withFilingCertificate(body, credential),
        otp: body.otp || null,
        action_token: body.action_token || null,
      });

      const { data: updated, error } = await db
        .from('einvoices')
        .update({
          irn: result.irn,
          ack_no: result.ack_no || null,
          ack_date: result.ack_date || null,
          signed_qr_code: result.signed_qr_code || null,
          status: 'generated',
          last_error: null,
          provider: result.provider || c.env.GST_PORTAL_PROVIDER,
        })
        .eq('id', row.id)
        .select()
        .single();
      if (error) throw error;

      // The ledger row carries the IRN too: the dashboard counts the
      // invoices still waiting for one (pending_irn) by reading
      // `transactions.irn`, and that count has to mean something.
      await db
        .from('transactions')
        .update({ irn: result.irn, irn_generated_at: new Date().toISOString() })
        .eq('id', txnId)
        .eq('workspace_id', orgId);

      return c.json(updated, 201);
    } catch (err) {
      // A portal error must never look like a success: the IRN stays empty,
      // the reason is on the row, and the row stays retryable.
      const failure = portalFailure(err);
      await db
        .from('einvoices')
        .update({ status: 'failed', last_error: failure.message.slice(0, 1000) })
        .eq('id', row.id);
      return errorResponse(c, 'PORTAL_ERROR', {
        message: failure.message,
        status: 502,
        details: { retryable: failure.retryable, einvoice_id: row.id, code: failure.code, portal: failure.details },
      });
    }
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function cancelEInvoiceHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const einvoiceId = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const reason = body.reason || 'Cancelled by the merchant';
    const db = getApiDb(c.env);

    const { data: einvoice } = await db
      .from('einvoices')
      .select('*')
      .eq('id', einvoiceId)
      .eq('workspace_id', orgId)
      .single();
    if (!einvoice) return errorResponse(c, 'NOT_FOUND', { message: 'E-invoice not found' });
    if (!einvoice.irn) return errorResponse(c, 'INVALID_INPUT', { message: 'This invoice has no IRN to cancel.' });
    if (einvoice.status === 'cancelled') return c.json(einvoice);

    // We cannot cancel the IRN by ourselves: until the portal has cancelled
    // it, the IRN is still live and the invoice is still filed. Marking our
    // row cancelled without asking the portal would be a lie.
    if (!portalConnected(c.env)) {
      return errorResponse(c, 'PORTAL_NOT_CONNECTED', {
        message: 'Cancelling an IRN needs the GST portal, which is not connected. The IRN is still valid.',
        status: 503,
      });
    }

    try {
      // The same credential the IRN was filed with: this shop's, for this
      // shop's GSTIN.
      const credential = await getPortalCredential(db, c.env, orgId, await sellerGstin(db, orgId));
      if (!credential) {
        return errorResponse(c, 'PORTAL_CREDENTIAL_MISSING', {
          message: 'This shop has no GST portal credential. Add it in settings and ask again.',
        });
      }

      const result = await cancelEInvoice(c.env, {
        irn: einvoice.irn,
        reason,
        credentials: withFilingCertificate(body, credential),
      });

      const { data: updated, error } = await db
        .from('einvoices')
        .update({
          status: 'cancelled',
          last_error: null,
          provider: result.provider || c.env.GST_PORTAL_PROVIDER,
        })
        .eq('id', einvoice.id)
        .select()
        .single();
      if (error) throw error;

      await logAudit(c, 'update', 'transaction', einvoice.transaction_id, null, { einvoice: einvoice.id, cancelled: true });
      return c.json(updated, 200);
    } catch (err) {
      const failure = portalFailure(err);
      await db.from('einvoices').update({ last_error: failure.message.slice(0, 1000) }).eq('id', einvoice.id);
      return errorResponse(c, 'PORTAL_ERROR', {
        message: failure.message,
        status: 502,
        details: { retryable: failure.retryable, einvoice_id: einvoice.id, code: failure.code },
      });
    }
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function createEWaybillHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const txnId = c.req.param('txn_id');
    const body = await c.req.json().catch(() => ({}));
    const db = getApiDb(c.env);

    const { data: transaction } = await db.from('transactions').select('*').eq('id', txnId).eq('workspace_id', orgId).single();
    if (!transaction) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });

    const { invoice, error: invoiceError } = await findInvoiceForTransaction(db, orgId, txnId);
    if (invoiceError) return errorResponse(c, 'INTERNAL_ERROR', { message: invoiceError.message });

    const fields = {
      transaction_id: txnId,
      workspace_id: orgId,
      from_address: body.from_address || null,
      to_address: body.to_address || null,
      transport_mode: body.transport_mode || 'Road',
      vehicle_number: body.vehicle_number || null,
      distance_km: body.distance_km || 0,
    };

    // The consignment the portal needs: the goods, the seller, the buyer.
    const context = await portalContext(db, orgId, transaction, invoice, body);

    // A consignment may have several e-way bills (one per vehicle), so the
    // retry reuses an unfinished request for this transaction rather than
    // adding a third one.
    const { data: existing } = await db
      .from('ewaybills')
      .select('*')
      .eq('workspace_id', orgId)
      .eq('transaction_id', txnId)
      .is('ewaybill_number', null)
      .limit(1);
    const prior = existing?.[0] || null;

    // The bill number comes from the portal. Until then there is none, and
    // the row says so: the old handler wrote EWB-<timestamp>, which looked
    // like a number the government had issued.
    const request = {
      ...fields,
      status: 'requested',
      attempts: (prior?.attempts || 0) + 1,
      last_error: null,
      provider: null,
      ewaybill_number: null,
      valid_from: null,
      valid_until: null,
    };

    let row;
    if (prior) {
      const { data, error } = await db.from('ewaybills').update(request).eq('id', prior.id).select().single();
      if (error) throw error;
      row = data;
    } else {
      const { data, error } = await db.from('ewaybills').insert(request).select().single();
      if (error) throw error;
      row = data;
    }

    await logAudit(c, 'create', 'transaction', txnId, null, { ewaybill: row.id });

    if (!portalConnected(c.env)) {
      return c.json({
        ...row,
        portal_connected: false,
        message: 'The request has been recorded. The GST portal is not connected, so no e-way bill number has been issued.',
      }, 201);
    }

    try {
      // The e-way bill carries no signature, but it still needs the shop's
      // own credential: the portal files it under that GSTIN.
      const credential = await getPortalCredential(db, c.env, orgId, context.seller.gstin);
      if (!credential) {
        return errorResponse(c, 'PORTAL_CREDENTIAL_MISSING', {
          message: context.seller.gstin
            ? `This shop has no GST portal credential for ${context.seller.gstin}. Add it in settings and ask again.`
            : 'Set your GSTIN in settings, then add the GST portal credentials for it.',
        });
      }

      const result = await requestEWaybill(c.env, {
        seller: context.seller,
        buyer: context.buyer,
        credentials: credential,
        transaction: {
          lines: context.lines,
          taxableValue: Number((context.taxableValuePaise / 100).toFixed(2)),
        },
        // The consignment must name the document it travels with.
        document: { number: context.invoiceNumber, date: context.invoiceDate },
        vehicle: {
          transport_mode: fields.transport_mode,
          vehicle_number: fields.vehicle_number,
          transporter_name: body.transporter_name || null,
        },
        distance: fields.distance_km,
      });

      const { data: updated, error } = await db
        .from('ewaybills')
        .update({
          ewaybill_number: result.ewaybill_number,
          valid_from: result.valid_from || null,
          valid_until: result.valid_until || null,
          generated_date: new Date().toISOString(),
          status: 'generated',
          last_error: null,
          provider: result.provider || c.env.GST_PORTAL_PROVIDER,
        })
        .eq('id', row.id)
        .select()
        .single();
      if (error) throw error;

      return c.json(updated, 201);
    } catch (err) {
      const failure = portalFailure(err);
      await db
        .from('ewaybills')
        .update({ status: 'failed', last_error: failure.message.slice(0, 1000) })
        .eq('id', row.id);
      return errorResponse(c, 'PORTAL_ERROR', {
        message: failure.message,
        status: 502,
        details: { retryable: failure.retryable, ewaybill_id: row.id, code: failure.code },
      });
    }
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
