import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';

export async function generateInvoiceHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: config } = await db.from('organization_gst_config').select('invoice_prefix').eq('organization_id', orgId).single();
    const prefix = config?.invoice_prefix || 'BPR';

    const { data: invoiceNum } = await db.rpc('next_invoice_number', { p_org_id: orgId, p_prefix: prefix });
    const invoiceNumber = invoiceNum || `INV-${Date.now()}`;

    const invoice = await db.from('invoices').insert({
      organization_id: orgId,
      invoice_number: invoiceNumber,
      customer_name: body.customer_name,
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
      organization_id: orgId,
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
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: txn, error } = await db.from('transactions')
      .select('*, partner:partner_id(member_name), service:service_id(name)')
      .eq('id', txnId)
      .eq('organization_id', orgId)
      .is('deleted_at', null)
      .single();
    if (error || !txn) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });

    const { data: org } = await db.from('organizations').select('name').eq('id', orgId).single();
    const { data: config } = await db.from('organization_gst_config').select('*').eq('organization_id', orgId).single();

    return c.json({ transaction: txn, organization: org, gst_config: config || {} });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
