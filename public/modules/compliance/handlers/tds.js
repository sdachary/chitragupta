import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';
import { TdsSchema } from "../../utils/schemas.js";
import { calculateTdsPaise } from '../../utils/tax.js';

export async function createTdsEntryHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = TdsSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    // The 194J threshold is annual and aggregate per payee, so it needs the
    // running total for this recipient in this financial year.
    let fyTotalPaidPaise = 0;
    if (body.section_code === '194J' && body.recipient_tan) {
      const { data: prior } = await db
        .from('tds_tracking')
        .select('amount_paise, filing_period')
        .eq('organization_id', orgId)
        .eq('recipient_tan', body.recipient_tan);
      const fy = body.filing_period || '';
      fyTotalPaidPaise = (prior || [])
        .filter((r) => !fy || r.filing_period === fy)
        .reduce((s, r) => s + Number(r.amount_paise || 0), 0);
    }

    // `amount` is the GST-exclusive value of the supply, per s.2(7).
    const taxablePaise = Math.round(body.amount * 100);
    const { rate: effectiveRate, amountPaise: tdsAmountPaise, notes } = calculateTdsPaise({
      taxablePaise,
      sectionCode: body.section_code,
      ratePercent: body.tds_rate,
      fyTotalPaidPaise: fyTotalPaidPaise + taxablePaise,
    });
    const tdsAmount = tdsAmountPaise / 100;

    const { data, error } = await db.from('tds_tracking').insert({
      organization_id: orgId,
      transaction_id: body.transaction_id,
      recipient_name: body.recipient_name,
      recipient_tan: body.recipient_tan,
      amount: body.amount,
      tds_rate: effectiveRate,
      tds_amount: tdsAmount,
      amount_paise: taxablePaise,
      tds_amount_paise: tdsAmountPaise,
      certificate_no: body.certificate_no,
      filing_period: body.filing_period,
      section_code: body.section_code,
      notes: notes.length ? notes.join(' ') : null
    }).select().single();
    if (error) throw error;
    try { await logAudit(c, 'create', 'tds_entry', data.id, null, data); } catch { /* best-effort audit */ }
    return c.json({ tdsEntry: data }, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getTdsEntriesHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('tds_tracking').select('*').eq('organization_id', orgId).order('created_at', { ascending: false });
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  const totalTds = (data || []).reduce((sum, t) => sum + Number(t.tds_amount || 0), 0);
  return c.json({ tdsEntries: data, totalTds: Math.round(totalTds * 100) / 100 });
}
