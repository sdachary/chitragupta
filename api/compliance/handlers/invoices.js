import { getApiDb } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';
import { resolveCustomerId } from '../../utils/customer.js';

export async function generateInvoiceHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    const db = getApiDb(c.env);

    const { data: config } = await db.from('workspace_gst_config').select('invoice_prefix').eq('workspace_id', orgId).single();
    const prefix = config?.invoice_prefix || 'BPR';

    // The customer id comes from the browser: it is checked against the shop
    // before it is stored (KAN-171).
    const { customerId, invalid } = await resolveCustomerId(db, orgId, body.customer_id);
    if (invalid) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'That customer is not in this shop.' });
    }

    const { data: invoiceNum } = await db.rpc('next_invoice_number', { p_workspace_id: orgId, p_prefix: prefix });
    const invoiceNumber = invoiceNum || `INV-${Date.now()}`;

    const invoice = await db.from('invoices').insert({
      workspace_id: orgId,
      invoice_number: invoiceNumber,
      customer_name: body.customer_name,
      customer_id: customerId,
      customer_email: body.customer_email,
      items: body.items || [],
      subtotal: body.subtotal || 0,
      tax_rate: body.tax_rate || 0,
      tax_amount: body.tax_amount || 0,
      total: body.total || 0,
      status: 'draft',
      transaction_ids: body.transaction_ids || []
    }).select().single();

    if (invoice.error) throw invoice.error;

    await Promise.resolve(db.from('invoice_audit_log').insert({
      workspace_id: orgId,
      invoice_number: invoiceNumber,
      action: 'created',
      new_values: body,
      performed_by: c.get('user')?.userId
    })).catch(() => {});

    return c.json({ invoice: invoice.data }, 201);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getInvoiceJsonHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const txnId = c.req.param('id');
    const db = getApiDb(c.env);

    const { data: txn, error } = await db.from('transactions')
      .select('*, partner:partner_id(member_name), service:service_id(name)')
      .eq('id', txnId)
      .eq('workspace_id', orgId)
      .is('deleted_at', null)
      .single();
    if (error || !txn) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });

    const { data: org } = await db.from('workspaces').select('name').eq('id', orgId).single();
    const { data: config } = await db.from('workspace_gst_config').select('*').eq('workspace_id', orgId).single();

    return c.json({ transaction: txn, organization: org, gst_config: config || {} });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

// The compliance page lists the shop's e-invoices and e-way bills. Neither
// route existed (KAN-129): the page called paths that were never registered,
// so it showed nothing at all.
export async function listEinvoicesHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const db = getApiDb(c.env);
    const status = c.req.query('status');

    let query = db.from('einvoices').select('*').eq('workspace_id', orgId).order('created_at', { ascending: false });
    if (status && status !== 'all') query = query.eq('status', status);

    const { data, error } = await query;
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ einvoices: data || [] });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function listEWaybillsHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const db = getApiDb(c.env);
    const status = c.req.query('status');

    let query = db.from('ewaybills').select('*').eq('workspace_id', orgId).order('created_at', { ascending: false });
    if (status && status !== 'all') query = query.eq('status', status);

    const { data, error } = await query;
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

    // An e-way bill carries no invoice number of its own — the bill it
    // belongs to has. The number lives on `invoices` (the ledger row has no
    // number), so resolve it the way the ledger does.
    const { data: invoices } = await db
      .from('invoices')
      .select('invoice_number, transaction_ids')
      .eq('workspace_id', orgId);

    const numberBy = new Map();
    for (const inv of invoices || []) {
      for (const txnId of inv.transaction_ids || []) numberBy.set(txnId, inv.invoice_number);
    }

    return c.json({
      ewaybills: (data || []).map((wb) => ({
        ...wb,
        invoice_number: numberBy.get(wb.transaction_id) || null,
      })),
    });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
