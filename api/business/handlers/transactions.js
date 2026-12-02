import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { CacheService } from '../../utils/cache-service.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';
import { TransactionSchema } from "../../utils/schemas.js";
import { toPaise } from '../../utils/crypto.js';
import { updateDynamicOwnership } from '../../utils/ownership.js';
import { checkBudgetsAfterTransaction } from '../../utils/budgets.js';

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
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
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
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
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
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const amountPaise = parsed.amount_paise || toPaise(parsed.amount);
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
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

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
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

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
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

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

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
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
    }));

    const { data, error } = await db.from('transactions').insert(enriched).select();
    if (error) throw error;

    await logAudit(c, 'batch_create', 'transaction', null, null, { count: enriched.length });
    return c.json({ transactions: data, count: data?.length || 0 }, 201);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function createEInvoiceHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const txnId = c.req.param('txn_id');
    const body = await c.req.json().catch(() => ({}));
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: transaction } = await db.from('transactions').select('*').eq('id', txnId).eq('workspace_id', orgId).single();
    if (!transaction) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });

    const einvoice = {
      transaction_id: txnId,
      workspace_id: orgId,
      invoice_number: body.invoice_number || `INV-${Date.now()}`,
      invoice_date: body.invoice_date || new Date().toISOString().split('T')[0],
      buyer_gstin: body.buyer_gstin,
      buyer_name: body.buyer_name,
      buyer_address: body.buyer_address,
      items: body.items || [],
      total_value: body.total_value || transaction.amount,
      irn: body.irn || null,
      ack_no: body.ack_no || null,
      ack_date: body.ack_date || null,
      status: body.status || 'draft',
      created_at: new Date().toISOString(),
    };

    const { data, error } = await db.from('einvoices').insert(einvoice).select().single();
    if (error) throw error;

    await logAudit(c, 'generate_einvoice', 'transaction', txnId);
    return c.json(data, 201);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function createEWaybillHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const txnId = c.req.param('txn_id');
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const ewaybill = {
      transaction_id: txnId,
      workspace_id: orgId,
      ewaybill_number: body.ewaybill_number || `EWB-${Date.now()}`,
      generated_date: new Date().toISOString().split('T')[0],
      valid_from: body.valid_from || new Date().toISOString().split('T')[0],
      valid_until: body.valid_until || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      from_address: body.from_address,
      to_address: body.to_address,
      transport_mode: body.transport_mode || 'Road',
      vehicle_number: body.vehicle_number || null,
      distance_km: body.distance_km || 0,
      status: body.status || 'active',
      created_at: new Date().toISOString(),
    };

    const { data, error } = await db.from('ewaybills').insert(ewaybill).select().single();
    if (error) throw error;

    await logAudit(c, 'generate_ewaybill', 'transaction', txnId);
    return c.json(data, 201);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
