import { z } from 'zod';
import { getSupabaseAdmin, getSupabase } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';

// A bill, as the merchant entered it.
//
// The browser used to POST to /billing — a route that does not exist, it went
// with the bepara API — and wrote sales_transactions straight to PostgREST as
// the anon role, so no bill was ever recorded (KAN-125).
//
// A bill is two rows that have to agree:
//   * `invoices`    — the document: number, lines, totals (integer paise)
//   * `transactions` — the ledger entry the dashboard and the reports read
// Both are written here, in one place, with the service role, scoped to the
// caller's workspace. The invoice number comes from the database sequence
// (next_invoice_number), never from the client.

const LineSchema = z.object({
  item_name: z.string().min(1, 'Item name is required').max(160),
  quantity: z.number().positive('Quantity must be positive'),
  unit_price: z.number().min(0, 'Price cannot be negative'),
  gst_rate: z.number().min(0).max(100),
  total_price: z.number().min(0),
  hsn_code: z.string().max(20).nullish(),
  unit: z.string().max(20).nullish(),
  variant_id: z.string().uuid().nullish(),
  variant_label: z.string().max(120).nullish(),
  batch_id: z.string().uuid().nullish(),
  batch_label: z.string().max(120).nullish(),
});

const InvoiceSchema = z.object({
  customer_name: z.string().min(1, 'Customer is required').max(160),
  customer_gstin: z.string().max(20).nullish(),
  customer_phone: z.string().max(20).nullish(),
  customer_email: z.string().max(160).nullish(),
  mode: z.enum(['Bill', 'GST Bill']),
  items: z.array(LineSchema).min(1, 'Add at least one item'),
  subtotal: z.number().min(0),
  tax_amount: z.number().min(0),
  sgst_amount: z.number().min(0),
  cgst_amount: z.number().min(0),
  igst_amount: z.number().min(0),
  grand_total: z.number().min(0),
  place_of_supply: z.string().max(40).nullish(),
});

export async function createInvoiceHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = InvoiceSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: config } = await db
      .from('workspace_gst_config')
      .select('invoice_prefix')
      .eq('workspace_id', orgId)
      .maybeSingle();
    const prefix = config?.invoice_prefix || 'BPR';

    const { data: invoiceNumber, error: numErr } = await db.rpc('next_invoice_number', {
      p_workspace_id: orgId,
      p_prefix: prefix,
    });
    if (numErr || !invoiceNumber) {
      throw new Error(`Could not issue an invoice number: ${numErr?.message || 'none returned'}`);
    }

    // Money is integer paise (the project rule); the rupee columns stay for
    // the reports that read them, but the *_paise ones are exact.
    const subtotalPaise = Math.round(body.subtotal * 100);
    const taxPaise = Math.round(body.tax_amount * 100);
    const totalPaise = Math.round(body.grand_total * 100);

    // One rate on the transaction, so a mixed-slab bill records no single rate
    // rather than a wrong one. The lines keep their own rates.
    const rates = [...new Set(body.items.map((i) => i.gst_rate))];
    const taxRate = rates.length === 1 ? rates[0] : 0;
    const summary = body.items.map((i) => `${i.item_name} ×${i.quantity}`).join(', ').slice(0, 500);

    const { data: txn, error: txnErr } = await db
      .from('transactions')
      .insert({
        workspace_id: orgId,
        type: 'income',
        amount: body.grand_total,
        amount_paise: totalPaise,
        description: summary,
        customer_name: body.customer_name,
        customer_gstin: body.customer_gstin || null,
        taxable_value_paise: subtotalPaise,
        gst_rate: taxRate,
        cgst_amount: body.cgst_amount,
        sgst_amount: body.sgst_amount,
        igst_amount: body.igst_amount,
        invoice_type: body.mode === 'GST Bill' ? 'regular' : 'bill_of_supply',
        place_of_supply: body.place_of_supply || null,
        status: 'settled',
      })
      .select()
      .single();
    if (txnErr) throw txnErr;

    const { data: invoice, error: invErr } = await db
      .from('invoices')
      .insert({
        workspace_id: orgId,
        invoice_number: invoiceNumber,
        customer_name: body.customer_name,
        customer_email: body.customer_email || null,
        items: body.items,
        subtotal: body.subtotal,
        subtotal_paise: subtotalPaise,
        tax_rate: taxRate,
        tax_amount: body.tax_amount,
        tax_amount_paise: taxPaise,
        total: body.grand_total,
        total_paise: totalPaise,
        // The table's own CHECK allows draft, sent, paid and overdue. A bill
        // handed to the customer is 'sent' — nothing has been paid yet.
        status: 'sent',
        transaction_ids: [txn.id],
      })
      .select()
      .single();
    if (invErr) {
      // A bill is two rows that have to agree. If the document failed, the
      // ledger entry must not stay behind — it would be a sale with no invoice.
      await db.from('transactions').delete().eq('id', txn.id);
      throw invErr;
    }

    await logAudit(c, 'create', 'invoice', invoice.id, null, {
      invoice_number: invoiceNumber,
      total: body.grand_total,
      lines: body.items.length,
    });

    return c.json({ invoice, transaction: txn }, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
