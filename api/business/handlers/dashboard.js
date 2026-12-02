import { getSupabaseAdmin, getSupabase } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';
import { lowStockCount } from '../../../lib/low-stock.ts';

// The dashboard's numbers, computed from the live tables in one place.
//
// The browser used to run six PostgREST queries against tables nothing writes
// (daily_sales_summary, sales_transactions, ... — all dead schema from the
// bepara era) as the `anon` role, so every tile was empty and every error was
// swallowed. The live ledger is `transactions`; this handler reads it with the
// service role and returns what the page renders.
//
// Money is integer paise (the project rule), so every *_paise field here is an
// integer and the page divides by 100 for display.
export async function getDashboardHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const [txnRes, stockRes, partyRes, serviceRes] = await Promise.all([
    db
      .from('transactions')
      .select('id, type, amount, amount_paise, cgst_amount, sgst_amount, igst_amount, customer_name, irn, invoice_type, created_at')
      .eq('workspace_id', orgId)
      .is('deleted_at', null)
      .gte('created_at', since),
    // Every item of the shop, including the ones at zero: an item that a
    // sale emptied is the most low-stock item there is. This query used to
    // filter `quantity > 0`, which quietly dropped the out-of-stock ones —
    // the bell and the Stock page counted them (they use lib/low-stock.ts on
    // the whole list), so the dashboard disagreed with the other two exactly
    // when a sale emptied the shelf (KAN-130).
    db.from('stock').select('quantity, min_stock_level').eq('workspace_id', orgId),
    db.from('parties').select('id, type').eq('workspace_id', orgId),
    db.from('services').select('id').eq('workspace_id', orgId),
  ]);

  if (txnRes.error) return errorResponse(c, 'INTERNAL_ERROR', { message: txnRes.error.message });

  const txns = txnRes.data || [];
  const sales = txns.filter((t) => t.type === 'income');
  const paise = (t) => Number(t.amount_paise ?? Math.round(Number(t.amount || 0) * 100));
  const taxPaise = (t) =>
    Math.round(
      (Number(t.cgst_amount || 0) + Number(t.sgst_amount || 0) + Number(t.igst_amount || 0)) * 100,
    );

  // 30-day sales series, bucketed by the Indian day — the same day boundary
  // the daily transaction cap uses (see utils/subscription.js).
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const byDay = new Map();
  for (const t of sales) {
    const day = new Date(new Date(t.created_at).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
    const row = byDay.get(day) || {
      sale_date: day,
      transaction_count: 0,
      total_amount_paise: 0,
      total_tax_paise: 0,
    };
    row.transaction_count += 1;
    row.total_amount_paise += paise(t);
    row.total_tax_paise += taxPaise(t);
    byDay.set(day, row);
  }

  return c.json({
    totals: {
      revenue_paise: sales.reduce((sum, t) => sum + paise(t), 0),
      orders: sales.length,
      gst_paise: sales.reduce((sum, t) => sum + taxPaise(t), 0),
      low_stock: lowStockCount(stockRes.data || []),
      customers: (partyRes.data || []).filter((p) => p.type === 'customer').length,
      suppliers: (partyRes.data || []).filter((p) => p.type === 'supplier').length,
      // A regular (tax) invoice needs an IRN; one without it is pending.
      pending_irn: sales.filter((t) => t.invoice_type === 'regular' && !t.irn).length,
      services: (serviceRes.data || []).length,
    },
    daily_sales: [...byDay.values()].sort((a, b) => a.sale_date.localeCompare(b.sale_date)),
    recent_transactions: txns
      .slice()
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, 5)
      .map((t) => ({
        id: t.id,
        type: t.type,
        amount_paise: paise(t),
        customer_name: t.customer_name,
        created_at: t.created_at,
      })),
  });
}
