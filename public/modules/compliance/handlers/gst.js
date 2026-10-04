import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';
import { GstConfigSchema, OrgGstConfigSchema } from "../../utils/schemas.js";
import { taxOnPaise } from '../../utils/tax.js';
const DEFAULT_HSN_CODES = {
  '9971': { description: 'Financial and related services', rate: 18 },
  '9972': { description: 'Real estate services', rate: 18 },
  '9973': { description: 'Leasing or rental services', rate: 18 },
  '9982': { description: 'Legal and accounting services', rate: 18 },
  '9983': { description: 'Other professional services', rate: 18 },
  '9984': { description: 'Telecommunications services', rate: 18 },
  '9985': { description: 'Support services', rate: 18 },
  '9992': { description: 'Education services', rate: 0 },
  '9994': { description: 'Other services', rate: 18 }
};

function getQuarterDates(quarter, year) {
  const quarters = {
    1: { start: `${year}-04-01`, end: `${year}-06-30` },
    2: { start: `${year}-07-01`, end: `${year}-09-30` },
    3: { start: `${year}-10-01`, end: `${year}-12-31` },
    4: { start: `${year + 1}-01-01`, end: `${year + 1}-03-31` }
  };
  return quarters[quarter] || quarters[1];
}

// Integer paise throughout. The previous float version split an odd tax amount
// into two halves that no longer re-added to the tax.
function calculateGST(amount, rate, isInterState = false) {
  const t = taxOnPaise(Math.round(amount * 100), rate, isInterState ? 'inter' : 'intra');
  return {
    cgst: t.cgstPaise / 100,
    sgst: t.sgstPaise / 100,
    igst: t.igstPaise / 100,
    totalTax: t.totalTaxPaise / 100,
  };
}

function getFilingDueDate(quarter, year) {
  const dueDates = {
    1: `${year}-07-31`,
    2: `${year}-10-31`,
    3: `${year + 1}-01-31`,
    4: `${year + 1}-05-31`
  };
  return dueDates[quarter] || `${year}-07-31`;
}

export async function getGstReportHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const quarter = parseInt(c.req.query('quarter') || '1');
    const year = parseInt(c.req.query('year') || new Date().getFullYear().toString());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { start: startDate, end: endDate } = getQuarterDates(quarter, year);

    const { data: transactions, error: txnError } = await db
      .from('transactions')
      .select('*, service:service_id(name)')
      .eq('business_id', orgId)
      .eq('type', 'income')
      .gte('created_at', startDate)
      .lte('created_at', endDate + 'T23:59:59');

    if (txnError) throw txnError;

    const { data: gstConfigs } = await db.from('service_gst_config').select('*').eq('organization_id', orgId);
    const configMap = new Map((gstConfigs || []).map((c) => [c.service_id, c]));

    const hsnSummary = {};
    const b2cSupplies = [];
    let totalTaxLiability = 0;

    for (const txn of transactions || []) {
      const serviceId = txn.service_id;
      let hsnCode = '9994';
      let gstRate = 18;
      let isInterState = false;

      if (serviceId && configMap.has(serviceId)) {
        const config = configMap.get(serviceId);
        if (config.hsn_code) hsnCode = config.hsn_code;
        if (config.gst_rate != null) gstRate = config.gst_rate;
        isInterState = config.is_inter_state || false;
      }

      const { cgst, sgst, igst, totalTax } = calculateGST(Number(txn.amount), gstRate, isInterState);

      if (!hsnSummary[hsnCode]) {
        hsnSummary[hsnCode] = { hsnCode, description: DEFAULT_HSN_CODES[hsnCode]?.description || 'Other services', totalValue: 0, cgst: 0, sgst: 0, igst: 0, totalTax: 0 };
      }
      hsnSummary[hsnCode].totalValue += Number(txn.amount);
      hsnSummary[hsnCode].cgst += cgst;
      hsnSummary[hsnCode].sgst += sgst;
      hsnSummary[hsnCode].igst += igst;
      hsnSummary[hsnCode].totalTax += totalTax;
      totalTaxLiability += totalTax;

      b2cSupplies.push({ invoiceNo: txn.id?.substring(0, 8).toUpperCase() || txn.id, amount: Number(txn.amount), tax: Math.round(totalTax * 100) / 100, date: txn.created_at });
    }

    return c.json({
      period: { quarter, year, startDate, endDate },
      hsnSummary: Object.values(hsnSummary).map((h) => ({ hsnCode: h.hsnCode, description: h.description, totalValue: Math.round(h.totalValue * 100) / 100, cgst: Math.round(h.cgst * 100) / 100, sgst: Math.round(h.sgst * 100) / 100, igst: Math.round(h.igst * 100) / 100, totalTax: Math.round(h.totalTax * 100) / 100 })),
      b2bSupplies: [],
      b2cSupplies,
      totalTaxLiability: Math.round(totalTaxLiability * 100) / 100,
      inputTaxCredit: 0,
      netTaxPayable: Math.round(totalTaxLiability * 100) / 100,
      filingDueDate: getFilingDueDate(quarter, year)
    });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getTaxSummaryHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const year = parseInt(c.req.query('year') || new Date().getFullYear().toString());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const yearlyData = { totalRevenue: 0, totalTaxCollected: 0, quarterlyBreakup: {} };

    for (let q = 1; q <= 4; q++) {
      const { start: startDate, end: endDate } = getQuarterDates(q, year);
      const { data: txns } = await db.from('transactions').select('*, service:service_id(name)').eq('business_id', orgId).eq('type', 'income').is('deleted_at', null).gte('created_at', startDate).lte('created_at', endDate + 'T23:59:59');
      const { data: gstConfigs } = await db.from('service_gst_config').select('*').eq('organization_id', orgId);
      const configMap = new Map((gstConfigs || []).map((c) => [c.service_id, c]));
      let quarterTax = 0, quarterRevenue = 0;
      for (const txn of txns || []) {
        let gstRate = 18;
        if (txn.service_id && configMap.has(txn.service_id)) gstRate = configMap.get(txn.service_id).gst_rate ?? 18;
        quarterTax += Number(txn.amount) * (gstRate / 100);
        quarterRevenue += Number(txn.amount);
      }
      yearlyData.quarterlyBreakup[`Q${q}`] = { revenue: Math.round(quarterRevenue * 100) / 100, taxCollected: Math.round(quarterTax * 100) / 100 };
      yearlyData.totalRevenue += quarterRevenue;
      yearlyData.totalTaxCollected += quarterTax;
    }

    yearlyData.totalRevenue = Math.round(yearlyData.totalRevenue * 100) / 100;
    yearlyData.totalTaxCollected = Math.round(yearlyData.totalTaxCollected * 100) / 100;

    return c.json({ year, ...yearlyData });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function exportTaxHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const format = c.req.query('format') || 'json';
    const year = parseInt(c.req.query('year') || new Date().getFullYear().toString());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const exportData = { organizationId: orgId, generatedAt: new Date().toISOString(), year, quarters: {} };

    for (let q = 1; q <= 4; q++) {
      const { start: startDate, end: endDate } = getQuarterDates(q, year);
      const { data: txns } = await db.from('transactions').select('*, service:service_id(name)').eq('business_id', orgId).eq('type', 'income').is('deleted_at', null).gte('created_at', startDate).lte('created_at', endDate + 'T23:59:59');
      const { data: gstConfigs } = await db.from('service_gst_config').select('*').eq('organization_id', orgId);
      const configMap = new Map((gstConfigs || []).map((c) => [c.service_id, c]));
      const invoices = [];
      for (const txn of txns || []) {
        let gstRate = 18, hsnCode = '9994';
        if (txn.service_id && configMap.has(txn.service_id)) { const config = configMap.get(txn.service_id); gstRate = config.gst_rate ?? 18; hsnCode = config.hsn_code || '9994'; }
        const tax = Number(txn.amount) * (gstRate / 100);
        invoices.push({ invoiceNo: txn.id?.substring(0, 8).toUpperCase() || txn.id, date: txn.created_at, description: txn.description || txn.service?.name || 'Service', hsnCode, amount: Number(txn.amount), gstRate, taxAmount: Math.round(tax * 100) / 100, total: Math.round((Number(txn.amount) + tax) * 100) / 100 });
      }
      exportData.quarters[`Q${q}`] = { period: { start: startDate, end: endDate }, invoices, totalRevenue: Math.round(invoices.reduce((sum, inv) => sum + inv.amount, 0) * 100) / 100, totalTax: Math.round(invoices.reduce((sum, inv) => sum + inv.taxAmount, 0) * 100) / 100 };
    }

    if (format === 'excel') {
      const csvRows = ['Quarter,Invoice No,Date,Description,HSN Code,Amount,GST Rate,Tax Amount,Total'];
      for (const [q, data] of Object.entries(exportData.quarters)) {
        for (const inv of data.invoices) csvRows.push(`${q},${inv.invoiceNo},${inv.date},${inv.description},${inv.hsnCode},${inv.amount},${inv.gstRate}%,${inv.taxAmount},${inv.total}`);
      }
      return c.text(csvRows.join('\n'), 200, { 'Content-Type': 'text/csv' });
    }
    return c.json(exportData);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function upsertServiceGstConfigHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const serviceId = c.req.param('serviceId');
    const body = GstConfigSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('service_gst_config').upsert({ organization_id: orgId, service_id: serviceId, hsn_code: body.hsn_code, gst_rate: body.gst_rate, is_inter_state: body.is_inter_state, updated_at: new Date().toISOString() }, { onConflict: 'organization_id,service_id' }).select().single();
    if (error) throw error;
    try { await logAudit(c, 'upsert', 'gst_config', `${orgId}_${serviceId}`, null, data); } catch { /* best-effort audit */ }
    return c.json({ gstConfig: data }, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getServiceGstConfigHandler(c) {
  const orgId = c.get('organizationId');
  const serviceId = c.req.param('serviceId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('service_gst_config').select('*').eq('organization_id', orgId).eq('service_id', serviceId).single();
  if (error && error.code !== 'PGRST116') return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json({ gstConfig: data || null });
}

export async function autoCategorizeTaxHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: services } = await db.from('services').select('id, name').eq('business_id', orgId).eq('is_active', true);
    const { data: existingConfigs } = await db.from('service_gst_config').select('service_id, hsn_code, gst_rate').eq('organization_id', orgId);
    const configMap = new Map((existingConfigs || []).map((c) => [c.service_id, c]));
    const updated = [];
    for (const service of services || []) {
      if (!configMap.has(service.id)) {
        const nameLower = service.name.toLowerCase();
        let hsnCode = '9994', gstRate = 18;
        if (nameLower.includes('education') || nameLower.includes('training')) { hsnCode = '9992'; gstRate = 0; }
        else if (nameLower.includes('consult') || nameLower.includes('legal')) { hsnCode = '9982'; gstRate = 18; }
        else if (nameLower.includes('financial') || nameLower.includes('bank')) { hsnCode = '9971'; gstRate = 18; }
        const { data: config } = await db.from('service_gst_config').upsert({ organization_id: orgId, service_id: service.id, hsn_code: hsnCode, gst_rate: gstRate, is_inter_state: false, created_at: new Date().toISOString() }, { onConflict: 'organization_id,service_id' }).select().single();
        if (config) updated.push({ service: service.name, hsnCode, gstRate });
      }
    }
    try { await logAudit(c, 'create', 'gst_config', orgId, null, { autoCategorized: true, count: updated.length }); } catch { /* best-effort audit */ }
    return c.json({ message: 'Auto-categorization complete', updatedServices: updated });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getOrgGstConfigHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('organization_gst_config').select('*').eq('organization_id', orgId).single();
  if (error && error.code !== 'PGRST116') return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json({ gstConfig: data || null });
}

export async function updateOrgGstConfigHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = OrgGstConfigSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('organization_gst_config').upsert({ organization_id: orgId, ...body, updated_at: new Date().toISOString() }, { onConflict: 'organization_id' }).select().single();
    if (error) throw error;
    try { await logAudit(c, 'upsert', 'gst_config', orgId, null, data); } catch { /* best-effort audit */ }
    return c.json({ gstConfig: data });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getHsnSacCodesHandler(c) {
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('hsn_sac_codes').select('*').eq('is_active', true).order('code');
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json({ codes: data });
}
