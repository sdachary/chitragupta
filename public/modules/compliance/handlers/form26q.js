import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';
import { quarterDates, fyLabel, panFromGstin } from '../../utils/tax.js';
import { buildForm26Q, form26QCsv, form26QHtml } from '../../utils/form26q.js';

// Columns read from tds_tracking. Explicit list rather than `*` so a new column
// cannot silently start flowing into a compliance export.
const TDS_COLUMNS = 'section_code, recipient_name, recipient_tan, amount, amount_paise, tds_rate, tds_amount, tds_amount_paise, certificate_no, filing_period, notes, created_at';

/** FY start year for "now": on or after 1 April the current year has begun. */
function currentFyStartYear(now = new Date()) {
  return now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
}

/**
 * GET /reports/tax/26q?fy=2025&quarter=1&format=json|csv|print
 *
 * Generates the quarterly 26Q statement for the organization in the request
 * context. This does NOT file anything with the TRC — that needs a portal login
 * and a Digital Signature Certificate, which is out of scope.
 */
export async function getForm26QHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const fyStartYear = parseInt(c.req.query('fy') || String(currentFyStartYear()), 10);
    const quarter = parseInt(c.req.query('quarter') || '1', 10);
    if (!Number.isInteger(fyStartYear) || fyStartYear < 2017 || fyStartYear > 2100) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'fy must be a four-digit financial-year start year, e.g. fy=2025' });
    }
    if (!(quarter >= 1 && quarter <= 4)) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'quarter must be 1 (Apr-Jun), 2 (Jul-Sep), 3 (Oct-Dec) or 4 (Jan-Mar)' });
    }

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { start, end } = quarterDates(quarter, fyStartYear);
    // Tenant isolation: every read is scoped to the organization in the request
    // context. A missing .eq('organization_id') here leaks one business's TDS
    // data into another business's compliance statement.
    const { data, error } = await db
      .from('tds_tracking')
      .select(TDS_COLUMNS)
      .eq('organization_id', orgId)
      .gte('created_at', start)
      .lte('created_at', end + 'T23:59:59.999Z');
    if (error) throw error;

    const { data: gstConfig } = await db
      .from('organization_gst_config')
      .select('gstin, business_name')
      .eq('organization_id', orgId)
      .maybeSingle();

    const statement = buildForm26Q(data || [], {
      fyStartYear,
      quarter,
      deductor: {
        name: gstConfig?.business_name || c.get('organization')?.name || null,
        // The deductor's own PAN is not a column anywhere; a GSTIN carries the PAN
        // in characters 3-12. Left null otherwise rather than invented.
        pan: panFromGstin(gstConfig?.gstin),
      },
    });

    const format = c.req.query('format') || 'json';
    const filename = `Form26Q-${statement.period.fy}-Q${quarter}`;
    if (format === 'csv') {
      return new Response(form26QCsv(statement), {
        status: 200,
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}.csv"` },
      });
    }
    if (format === 'print') {
      return new Response(form26QHtml(statement), {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    return c.json(statement);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}