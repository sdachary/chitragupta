import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';
import { CacheService } from '../utils/cache-service.js';
import { errorResponse, validationErrorResponse } from '../utils/errors.js';
import { logAudit } from '../utils/audit-log.js';
import { TransactionSchema, BaseTransactionSchema, InvoiceSchema, ServiceSchema, GstConfigSchema, OrgGstConfigSchema, TDS_RATES, TdsSchema, InvitePartnerSchema, generateInvoiceNumber } from '../utils/schemas.js';
import { authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import { updateDynamicOwnership } from '../utils/ownership.js';
import { checkBudgetsAfterTransaction } from '../utils/budgets.js';
import { subscriptionLimitCheck } from '../utils/subscription.js';

export function registerComplianceRoutes(app) {
  // --- Custom Reports ---
  const CustomReportSchema = z.object({
    filters: z.object({
      dateRange: z.object({ start: z.string(), end: z.string() }).optional(),
      types: z.array(z.enum(['income', 'expense', 'investment', 'withdrawal', 'settlement'])).optional(),
      partners: z.array(z.string().uuid()).optional(),
      services: z.array(z.string().uuid()).optional(),
    }),
    groupBy: z.enum(['partner', 'service', 'month', 'type', 'none']).default('none'),
  });

  app.post('/api/v1/organizations/:org_id/custom-reports', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const orgId = c.get('organizationId');
      const body = CustomReportSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      let query = db.from('transactions').select('*, partner:partner_id(member_name), service:service_id(name)').eq('business_id', orgId).is('deleted_at', null);

      if (body.filters.dateRange) {
        query = query.gte('created_at', body.filters.dateRange.start).lte('created_at', body.filters.dateRange.end);
      }
      if (body.filters.types) {
        query = query.in('type', body.filters.types);
      }
      if (body.filters.partners) {
        query = query.in('partner_id', body.filters.partners);
      }
      if (body.filters.services) {
        query = query.in('service_id', body.filters.services);
      }

      const { data: transactions, error } = await query.order('created_at', { ascending: false });
      if (error) throw error;

      let reportData;
      if (body.groupBy === 'partner') {
        const grouped = {};
        for (const t of transactions || []) {
          const key = t.partner?.member_name || 'Unassigned';
          if (!grouped[key]) grouped[key] = { partner: key, count: 0, total: 0, transactions: [] };
          grouped[key].count++;
          grouped[key].total += Number(t.amount);
          grouped[key].transactions.push(t);
        }
        reportData = Object.values(grouped);
      } else if (body.groupBy === 'service') {
        const grouped = {};
        for (const t of transactions || []) {
          const key = t.service?.name || 'No Service';
          if (!grouped[key]) grouped[key] = { service: key, count: 0, total: 0 };
          grouped[key].count++;
          grouped[key].total += Number(t.amount);
        }
        reportData = Object.values(grouped);
      } else if (body.groupBy === 'month') {
        const grouped = {};
        for (const t of transactions || []) {
          const d = new Date(t.created_at);
          const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
          if (!grouped[key]) grouped[key] = { month: key, count: 0, total: 0 };
          grouped[key].count++;
          grouped[key].total += Number(t.amount);
        }
        reportData = Object.values(grouped).sort((a, b) => a.month.localeCompare(b.month));
      } else if (body.groupBy === 'type') {
        const grouped = {};
        for (const t of transactions || []) {
          if (!grouped[t.type]) grouped[t.type] = { type: t.type, count: 0, total: 0 };
          grouped[t.type].count++;
          grouped[t.type].total += Number(t.amount);
        }
        reportData = Object.values(grouped);
      } else {
        reportData = transactions;
      }

      return c.json({ filters: body.filters, groupBy: body.groupBy, total: transactions?.length || 0, data: reportData });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ════════════════════════════════════════════════════════════════════════
  // GST TAX CONFIGURATION & REPORTS
  // ════════════════════════════════════════════════════════════════════════

  const GST_RATES = [0, 5, 12, 18, 28];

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

  function calculateGST(amount, rate, isInterState = false) {
    const taxAmount = amount * (rate / 100);
    if (isInterState) {
      return { cgst: 0, sgst: 0, igst: taxAmount, totalTax: taxAmount };
    }
    return { cgst: taxAmount / 2, sgst: taxAmount / 2, igst: 0, totalTax: taxAmount };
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

  app.get('/api/v1/organizations/:org_id/reports/tax/gst', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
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
  });

  app.get('/api/v1/organizations/:org_id/reports/tax/summary', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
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
  });

  app.get('/api/v1/organizations/:org_id/reports/tax/export', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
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
  });

  app.post('/api/v1/organizations/:org_id/services/:serviceId/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const serviceId = c.req.param('serviceId');
      const body = GstConfigSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data, error } = await db.from('service_gst_config').upsert({ organization_id: orgId, service_id: serviceId, hsn_code: body.hsn_code, gst_rate: body.gst_rate, is_inter_state: body.is_inter_state, updated_at: new Date().toISOString() }, { onConflict: 'organization_id,service_id' }).select().single();
      if (error) throw error;
      try { await logAudit(c, 'upsert', 'gst_config', `${orgId}_${serviceId}`, null, data); } catch (_) {}
      return c.json({ gstConfig: data }, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.get('/api/v1/organizations/:org_id/services/:serviceId/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const serviceId = c.req.param('serviceId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('service_gst_config').select('*').eq('organization_id', orgId).eq('service_id', serviceId).single();
    if (error && error.code !== 'PGRST116') return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ gstConfig: data || null });
  });

  app.post('/api/v1/organizations/:org_id/tax/categorize', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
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
      try { await logAudit(c, 'create', 'gst_config', orgId, null, { autoCategorized: true, count: updated.length }); } catch (_) {}
      return c.json({ message: 'Auto-categorization complete', updatedServices: updated });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.get('/api/v1/organizations/:org_id/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('organization_gst_config').select('*').eq('organization_id', orgId).single();
    if (error && error.code !== 'PGRST116') return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ gstConfig: data || null });
  });

  app.put('/api/v1/organizations/:org_id/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const body = OrgGstConfigSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data, error } = await db.from('organization_gst_config').upsert({ organization_id: orgId, ...body, updated_at: new Date().toISOString() }, { onConflict: 'organization_id' }).select().single();
      if (error) throw error;
      try { await logAudit(c, 'upsert', 'gst_config', orgId, null, data); } catch (_) {}
      return c.json({ gstConfig: data });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.get('/api/v1/hsn-sac-codes', async (c) => {
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('hsn_sac_codes').select('*').eq('is_active', true).order('code');
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ codes: data });
  });

  app.post('/api/v1/organizations/:org_id/invoices/generate', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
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
  });

  app.get('/api/v1/organizations/:org_id/invoices/:id/json', authMiddleware, organizationContextMiddleware, async (c) => {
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
  });

  app.post('/api/v1/organizations/:org_id/tds', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const body = TdsSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const effectiveRate = body.tds_rate !== 10 ? body.tds_rate : (TDS_RATES[body.section_code]?.rate || 10);
      const tdsAmount = body.amount * (effectiveRate / 100);

      const { data, error } = await db.from('tds_tracking').insert({
        organization_id: orgId,
        transaction_id: body.transaction_id,
        recipient_name: body.recipient_name,
        recipient_tan: body.recipient_tan,
        amount: body.amount,
        tds_rate: effectiveRate,
        tds_amount: tdsAmount,
        amount_paise: Math.round(body.amount * 100),
        tds_amount_paise: Math.round(tdsAmount * 100),
        certificate_no: body.certificate_no,
        filing_period: body.filing_period,
        section_code: body.section_code
      }).select().single();
      if (error) throw error;
      try { await logAudit(c, 'create', 'tds_entry', data.id, null, data); } catch (_) {}
      return c.json({ tdsEntry: data }, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.get('/api/v1/organizations/:org_id/tds', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('tds_tracking').select('*').eq('organization_id', orgId).order('created_at', { ascending: false });
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    const totalTds = (data || []).reduce((sum, t) => sum + Number(t.tds_amount || 0), 0);
    return c.json({ tdsEntries: data, totalTds: Math.round(totalTds * 100) / 100 });
  });

  // --- Legacy Business Routes ---
  // DEPRECATED: These routes are deprecated. Use /api/v1/organizations/:org_id instead.

  app.get('/api/businesses/:businessId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const organization = c.get('organization');
    c.header('Deprecation', 'true');
    c.header('Link', '</api/v1/organizations/:org_id>; rel="alternate"');
    return c.json({ id: organization.id, name: organization.name, status: organization.status, subscription_tier: organization.subscription_tier });
  });

  app.get('/api/businesses/:businessId/transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const page = Math.max(1, parseInt(c.req.query('page') || '1'));
    const pageSize = Math.min(100, Math.max(1, parseInt(c.req.query('pageSize') || '15')));
    const search = c.req.query('search') || '';
    const type = c.req.query('type') || '';
    const partner = c.req.query('partner') || '';
    const dateFrom = c.req.query('dateFrom') || '';
    const dateTo = c.req.query('dateTo') || '';

    let query = db.from('transactions').select('*, partner:partner_id(member_name), service:service_id(name)', { count: 'exact' }).eq('business_id', orgId).is('deleted_at', null);

    if (type && type !== 'all' && ['income', 'expense', 'investment', 'withdrawal', 'settlement'].includes(type)) query = query.eq('type', type);
    if (partner && partner !== 'all') query = query.eq('partner_id', partner);
    if (dateFrom) query = query.gte('created_at', dateFrom);
    if (dateTo) query = query.lte('created_at', dateTo + 'T23:59:59');
    if (search) {
      const { data: partnerIds } = await db.from('business_members').select('id').ilike('member_name', `%${search}%`);
      const partnerIdList = (partnerIds || []).map(p => p.id);
      if (partnerIdList.length > 0) {
        query = query.or(`description.ilike.%${search}%,partner_id.in.(${partnerIdList.join(',')})`);
      } else {
        query = query.ilike('description', `%${search}%`);
      }
    }

    const { data, error, count } = await query.order('created_at', { ascending: false }).range((page - 1) * pageSize, page * pageSize - 1);
    c.header('Deprecation', 'true');
    c.header('Link', '</api/v1/organizations/:org_id/transactions>; rel="alternate"');
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ transactions: data, total: count || data.length, page, pageSize });
  });

  app.post('/api/businesses/:businessId/transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c, next) => { const limitErr = await subscriptionLimitCheck(c, 'transactions'); if (limitErr) return limitErr; await next(); }, rbacMiddleware('canManageTransactions'), async (c) => {
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    let insertedId = null;
    let insertedData = null;
    try {
      const orgId = c.get('organizationId');
      const body = TransactionSchema.parse(await c.req.json());
      const user = c.get('user');

      // Enhanced income transaction handling
      if (body.type === 'income' && (body.revenue_amount !== undefined || body.cost_amount !== undefined)) {
        const revenue = Number(body.revenue_amount || 0);
        const cost = Number(body.cost_amount || 0);

        // Scenario 1: Revenue=0 AND Cost=0 → no effect
        if (revenue === 0 && cost === 0) {
          return c.json({ skipped: true, reason: 'Both revenue and cost are zero. No transaction created.' }, 200);
        }

        // Calculate amount as revenue (for backward compatibility)
        const effectiveAmount = revenue || cost || 0;
        const needsRefinement = 
          // Scenario 2: Revenue=0 AND Cost≠0
          (revenue === 0 && cost > 0) ||
          // Scenario 4: Revenue≠0 AND Amount Received = 'pending'
          (revenue > 0 && body.amount_received_by === 'pending');

        const { data, error } = await db.from('transactions').insert({
          business_id: orgId,
          type: 'income',
          amount: effectiveAmount,
          description: body.description || '',
          partner_id: body.partner_id || null,
          service_id: body.service_id || null,
          customer_name: body.customer_name || null,
          revenue_amount: revenue,
          cost_amount: cost,
          expense_borne_by: body.expense_borne_by || null,
          amount_received_by: body.amount_received_by || null,
          needs_refinement: needsRefinement,
          hsn_sac_code: body.hsn_sac_code,
          gst_rate: body.gst_rate,
          cgst_amount: body.cgst_amount,
          sgst_amount: body.sgst_amount,
          igst_amount: body.igst_amount,
          created_at: body.created_at || new Date().toISOString()
        }).select().single();
        if (error) throw error;
        insertedId = data.id;
        insertedData = data;
      } else {
        // Standard transaction (non-income or simple income)
        const { data, error } = await db.from('transactions').insert({ business_id: orgId, ...body }).select().single();
        if (error) throw error;
        insertedId = data.id;
        insertedData = data;

        if (body.type === 'investment' || body.type === 'withdrawal') {
          const { error: ownershipError } = await db.rpc('calculate_ownership_percentage', { p_business_id: orgId });
          if (ownershipError) {
            await db.from('transactions').delete().eq('id', insertedId);
            throw new Error('Ownership update failed: ' + ownershipError.message);
          }
        }
      }

      const newAlerts = await checkBudgetsAfterTransaction(orgId, body.type, body.amount || body.revenue_amount || 0, body.partner_id, db);
      c.header('Deprecation', 'true');
      c.header('Link', '</api/v1/organizations/:org_id/transactions>; rel="alternate"');
      try { await logAudit(c, 'create', 'transaction', insertedId, null, insertedData); } catch (_) {}
      return c.json({ ...insertedData, new_budget_alerts: newAlerts }, 201);
    } catch (e) {
      if (insertedId) {
        try { await db.from('transactions').delete().eq('id', insertedId); } catch (_) {}
      }
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.patch('/api/businesses/:businessId/transactions/:txnId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const txnId = c.req.param('txnId');
      const body = BaseTransactionSchema.partial().parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      
      const { data: existing } = await db.from('transactions').select('*').eq('id', txnId).eq('business_id', orgId).single();
      if (!existing) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });

      // If refining, clear needs_refinement when revenue and amount_received_by are set
      if (existing.needs_refinement && body.revenue_amount !== undefined && body.amount_received_by && body.amount_received_by !== 'pending') {
        body.needs_refinement = false;
      }

      const { data, error } = await db.from('transactions').update(body).eq('id', txnId).eq('business_id', orgId).select().single();
      if (error) throw error;

      if (existing.type === 'investment' || existing.type === 'withdrawal' || body.type === 'investment' || body.type === 'withdrawal') {
        await updateDynamicOwnership(orgId, db);
      }

      await logAudit(c, 'update', 'transaction', txnId, existing, data);
      return c.json(data);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.delete('/api/businesses/:businessId/transactions/:txnId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const txnId = c.req.param('txnId');
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: existing } = await db.from('transactions').select('*').eq('id', txnId).eq('business_id', orgId).single();
      if (!existing) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });
      if (existing.deleted_at) return errorResponse(c, 'INVALID_INPUT', { message: 'Transaction already deleted' });

      const { error } = await db.from('transactions').update({ deleted_at: new Date().toISOString(), deleted_by: user.userId }).eq('id', txnId).eq('business_id', orgId);
      if (error) throw error;

      if (existing.type === 'investment' || existing.type === 'withdrawal') {
        await updateDynamicOwnership(orgId, db);
      }

      await logAudit(c, 'delete', 'transaction', txnId, existing, null);
      return c.json({ success: true });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.patch('/api/businesses/:businessId/transactions/:txnId/restore', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const txnId = c.req.param('txnId');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: existing } = await db.from('transactions').select('*').eq('id', txnId).eq('business_id', orgId).single();
      if (!existing) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });
      if (!existing.deleted_at) return errorResponse(c, 'INVALID_INPUT', { message: 'Transaction is not deleted' });

      const { error } = await db.from('transactions').update({ deleted_at: null, deleted_by: null }).eq('id', txnId).eq('business_id', orgId);
      if (error) throw error;

      await logAudit(c, 'update', 'transaction', txnId, null, { restored: true });
      return c.json({ success: true });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.get('/api/businesses/:businessId/members', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('business_members').select('*').eq('business_id', orgId);
    c.header('Deprecation', 'true');
    c.header('Link', '</api/v1/organizations/:org_id/members>; rel="alternate"');
    return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json(data);
  });

  app.post('/api/businesses/:businessId/invite-partner', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const orgId = c.get('organizationId');
      const user = c.get('user');
      const body = InvitePartnerSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      let userId = null;

      if (body.is_silent) {
        userId = null;
      } else {
        if (!body.email) {
          return errorResponse(c, 'INVALID_INPUT', { message: 'Email is required for non-silent partners' });
        }
        const { data: userRecord } = await db.from('users').select('id').eq('email', body.email).single();
        if (!userRecord) return errorResponse(c, 'NOT_FOUND', { message: 'User not found. The partner must have a Chitragupta account.' });
        userId = userRecord.id;
      }

      const { data: existingMembers } = await db.from('business_members').select('ownership_percentage').eq('organization_id', orgId);
      const currentTotal = existingMembers?.reduce((sum, m) => sum + Number(m.ownership_percentage), 0) || 0;
      const newTotal = currentTotal + Number(body.ownership);
      
      if (newTotal > 100) {
        return errorResponse(c, 'INVALID_INPUT', { message: `Adding this partner would make total ownership ${newTotal}% (currently ${currentTotal}%). Maximum allowed is 100%.` });
      }

      const { data, error } = await db.from('business_members').insert({ 
        business_id: orgId, 
        user_id: userId, 
        member_name: body.partnerName, 
        role: body.role, 
        ownership_percentage: body.ownership,
        is_silent: body.is_silent || false
      }).select().single();

      if (!error) {
        const ipAddr = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || '127.0.0.1';
        const ua = c.req.header('user-agent') || '';
        await db.from('consent_records').insert({
          user_id: user.userId,
          feature: 'partner_data',
          granted: true,
          ip_address: ipAddr,
          user_agent: ua,
        }).catch(() => {});
      }
      
      if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
      try { await logAudit(c, 'create', 'partner', data.id, null, data); } catch (_) {}
      c.header('Deprecation', 'true');
      c.header('Link', '</api/v1/auth/invite>; rel="alternate"');
      return c.json(data);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      throw e;
    }
  });

  // Update member ownership percentage
  app.patch('/api/v1/organizations/:org_id/members/:memberId/ownership', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.req.param('org_id');
      const memberId = c.req.param('memberId');
      const { ownership_percentage } = await c.req.json();
      
      // Validate ownership percentage
      const ownership = Number(ownership_percentage);
      if (isNaN(ownership) || ownership < 0 || ownership > 100) {
        return errorResponse(c, 'INVALID_INPUT', { message: 'Ownership percentage must be between 0 and 100' });
      }
      
      // Check if setting this ownership would exceed 100% total (excluding this member's current ownership)
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data: members } = await db.from('business_members').select('ownership_percentage, id').eq('organization_id', orgId);
      const currentTotal = members?.reduce((sum, m) => sum + Number(m.ownership_percentage), 0) || 0;
      const memberToUpdate = members?.find(m => m.id === memberId);
      const currentMemberOwnership = memberToUpdate ? Number(memberToUpdate.ownership_percentage) : 0;
      const newTotal = currentTotal - currentMemberOwnership + ownership;
      
      if (newTotal > 100) {
        return errorResponse(c, 'INVALID_INPUT', { message: `Setting ownership to ${ownership}% would make total ownership ${newTotal}% (excluding this member's current ${currentMemberOwnership}%). Maximum allowed is 100%.` });
      }
      
      const { data, error } = await db.from('business_members')
        .update({ ownership_percentage: ownership })
        .eq('id', memberId)
        .select()
        .single();
        
      if (error) throw error;
      try { await logAudit(c, 'update', 'member', memberId, { ownership_percentage: currentMemberOwnership }, { ownership_percentage: ownership }); } catch (_) {}
      return c.json(data);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.get('/api/businesses/:businessId/settlements/calculate', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const orgId = c.get('organizationId');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data: members, error: membersError } = await db.from('business_members').select('*').eq('business_id', orgId);
      const { data: txns, error: txnsError } = await db.from('transactions').select('*').eq('business_id', orgId).is('deleted_at', null);

      if (membersError) throw new Error(`Members query failed: ${membersError.message}`);
      if (txnsError) throw new Error(`Transactions query failed: ${txnsError.message}`);

      let totalIncome = 0;
      let totalExpense = 0;

      const expensesPaid = {};
      const revenueReceived = {};
      const profitShares = {};
      const withdrawals = {};
      const investments = {};
      const settlementAdjustments = {};

      (members || []).forEach(m => {
        expensesPaid[m.id] = 0;
        revenueReceived[m.id] = 0;
        profitShares[m.id] = 0;
        withdrawals[m.id] = 0;
        investments[m.id] = 0;
        settlementAdjustments[m.id] = 0;
      });

      (txns || []).forEach(t => {
        const amount = Number(t.amount || 0);

        if (t.type === 'income') {
          const revenue = Number(t.revenue_amount || amount || 0);
          const cost = Number(t.cost_amount || 0);
          const profit = revenue - cost;

          totalIncome += revenue;
          totalExpense += cost;

          (members || []).forEach(m => {
            profitShares[m.id] += profit * (Number(m.ownership_percentage) / 100);
          });

          if (t.expense_borne_by && expensesPaid[t.expense_borne_by] !== undefined) {
            expensesPaid[t.expense_borne_by] += cost;
          }

          if (t.amount_received_by && revenueReceived[t.amount_received_by] !== undefined) {
            revenueReceived[t.amount_received_by] += revenue;
          }
        } else if (t.type === 'expense') {
          totalExpense += amount;

          (members || []).forEach(m => {
            profitShares[m.id] -= amount * (Number(m.ownership_percentage) / 100);
          });

          const payerId = t.expense_borne_by || t.partner_id;
          if (payerId && expensesPaid[payerId] !== undefined) {
            expensesPaid[payerId] += amount;
          }
        } else if (t.type === 'investment' && t.partner_id) {
          if (investments[t.partner_id] !== undefined) {
            investments[t.partner_id] += amount;
          }
        } else if (t.type === 'withdrawal' && t.partner_id) {
          if (withdrawals[t.partner_id] !== undefined) {
            withdrawals[t.partner_id] += amount;
          }
        } else if (t.type === 'settlement') {
          if (t.partner_id && settlementAdjustments[t.partner_id] !== undefined) {
            settlementAdjustments[t.partner_id] += amount;
          }
          if (t.amount_received_by && settlementAdjustments[t.amount_received_by] !== undefined) {
            settlementAdjustments[t.amount_received_by] -= amount;
          }
        }
      });

      const expectedExpenseShare = {};
      const operationalBalances = {};
      const profitBalances = {};
      const balances = {};

      (members || []).forEach(m => {
        const sharePct = Number(m.ownership_percentage) / 100;
        expectedExpenseShare[m.id] = totalExpense * sharePct;

        operationalBalances[m.id] = expensesPaid[m.id] - expectedExpenseShare[m.id] + settlementAdjustments[m.id];
        profitBalances[m.id] = profitShares[m.id] - withdrawals[m.id] + investments[m.id];
        balances[m.id] = operationalBalances[m.id];
      });

      const p2pSettlements = [];
      const debtors = [];
      const creditors = [];

      Object.entries(operationalBalances).forEach(([id, balance]) => {
        if (balance < -0.01) debtors.push({ id, amount: Math.abs(balance) });
        else if (balance > 0.01) creditors.push({ id, amount: balance });
      });

      let dIdx = 0, cIdx = 0;
      while (dIdx < debtors.length && cIdx < creditors.length) {
        const d = debtors[dIdx];
        const c = creditors[cIdx];
        const settlementAmount = Math.min(d.amount, c.amount);

        p2pSettlements.push({
          from: d.id,
          to: c.id,
          amount: settlementAmount,
          fromName: (members || []).find(m => m.id === d.id)?.member_name || 'Partner',
          toName: (members || []).find(m => m.id === c.id)?.member_name || 'Partner'
        });

        d.amount -= settlementAmount;
        c.amount -= settlementAmount;

        if (d.amount < 0.01) dIdx++;
        if (c.amount < 0.01) cIdx++;
      }

      return c.json({
        income: totalIncome,
        expense: totalExpense,
        netProfit: totalIncome - totalExpense,
        balances,
        operationalBalances,
        expectedExpenseShare,
        expensesPaid,
        profitShares,
        withdrawals,
        profitBalances,
        p2pSettlements
      });
    } catch (err) {
      console.error(`[${c.get('requestId')}] Legacy settlement calculation error:`, err);
      return errorResponse(c, 'INTERNAL_ERROR', { message: err.message || 'Settlement calculation failed', requestId: c.get('requestId') });
    }
  });

  // --- Legacy Service CRUD ---
  app.get('/api/businesses/:businessId/services', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('services').select('*').eq('business_id', orgId).eq('is_active', true);
    c.header('Deprecation', 'true');
    c.header('Link', '</api/v1/organizations/:org_id/services>; rel="alternate"');
    return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json(data);
  });

  app.post('/api/businesses/:businessId/services', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), async (c) => {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('services').insert({ business_id: orgId, ...body }).select().single();
    c.header('Deprecation', 'true');
    c.header('Link', '</api/v1/organizations/:org_id/services>; rel="alternate"');
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    try { await logAudit(c, 'create', 'service', data.id, null, data); } catch (_) {}
    return c.json(data, 201);
  });

  app.put('/api/businesses/:businessId/services/:serviceId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), async (c) => {
    const serviceId = c.req.param('serviceId');
    const orgId = c.get('organizationId');
    const body = ServiceSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('services').update(body).eq('id', serviceId).eq('business_id', orgId).select().single();
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    try { await logAudit(c, 'update', 'service', serviceId, null, data); } catch (_) {}
    return c.json(data);
  });

  app.delete('/api/businesses/:businessId/services/:serviceId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), async (c) => {
    const serviceId = c.req.param('serviceId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { error } = await db.from('services').update({ is_active: false }).eq('id', serviceId);
    c.header('Deprecation', 'true');
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    try { await logAudit(c, 'delete', 'service', serviceId, null, null); } catch (_) {}
    return c.json({ success: true });
  });

  // --- Recurring Transactions ---

  const RecurringTransactionSchema = z.object({
    type: z.enum(['income', 'expense', 'investment', 'withdrawal']),
    amount: z.number().positive(),
    description: z.string().optional(),
    partner_id: z.string().uuid().nullable().optional(),
    service_id: z.string().uuid().nullable().optional(),
    frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
    day_of_month: z.number().int().min(1).max(31).nullable().optional(),
    day_of_week: z.number().int().min(0).max(6).nullable().optional(),
    next_occurrence: z.string(),
    end_date: z.string().nullable().optional(),
    max_occurrences: z.number().int().positive().nullable().optional(),
    is_active: z.boolean().optional(),
  });

  app.get('/api/v1/organizations/:org_id/recurring-transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('recurring_transactions').select('*, partner:partner_id(member_name), service:service_id(name)').eq('organization_id', orgId).order('next_occurrence', { ascending: true });
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ recurringTransactions: data });
  });

  app.post('/api/v1/organizations/:org_id/recurring-transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c, next) => { const limitErr = await subscriptionLimitCheck(c, 'transactions'); if (limitErr) return limitErr; await next(); }, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const userId = c.get('user').userId;
      const body = RecurringTransactionSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data, error } = await db.from('recurring_transactions').insert({
        organization_id: orgId, business_id: orgId, created_by: userId,
        type: body.type, amount: body.amount, description: body.description,
        partner_id: body.partner_id || null, service_id: body.service_id || null,
        frequency: body.frequency, day_of_month: body.day_of_month || null, day_of_week: body.day_of_week || null,
        next_occurrence: body.next_occurrence, end_date: body.end_date || null, max_occurrences: body.max_occurrences || null,
      }).select().single();
      if (error) throw error;
      try { await logAudit(c, 'create', 'recurring_transaction', data.id, null, data); } catch (_) {}
      return c.json({ recurringTransaction: data }, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.patch('/api/v1/organizations/:org_id/recurring-transactions/:id', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const id = c.req.param('id');
      const orgId = c.get('organizationId');
      const body = RecurringTransactionSchema.partial().parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data, error } = await db.from('recurring_transactions').update(body).eq('id', id).eq('organization_id', orgId).select().single();
      if (error) throw error;
      try { await logAudit(c, 'update', 'recurring_transaction', id, null, data); } catch (_) {}
      return c.json({ recurringTransaction: data });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.delete('/api/v1/organizations/:org_id/recurring-transactions/:id', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    const id = c.req.param('id');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { error } = await db.from('recurring_transactions').update({ is_active: false }).eq('id', id);
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    try { await logAudit(c, 'delete', 'recurring_transaction', id, null, null); } catch (_) {}
    return c.json({ success: true });
  });

  app.get('/api/v1/organizations/:org_id/archive/export', authMiddleware, organizationContextMiddleware, async (c) => {
    try {
      const orgId = c.get('organizationId');
      const before = c.req.query('before');
      const format = c.req.query('format') || 'json';
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      let query = db.from('transactions').select('*, partner:partner_id(member_name), service:service_id(name)')
        .eq('business_id', orgId)
        .is('deleted_at', null)
        .order('created_at', { ascending: true });
      if (before) query = query.lt('created_at', before + 'T23:59:59');

      const { data: transactions, error } = await query;
      if (error) throw error;

      if (format === 'csv') {
        const headers = ['id', 'type', 'amount', 'description', 'partner', 'service', 'created_at', 'hsn_sac_code', 'gst_rate', 'cgst_amount', 'sgst_amount', 'igst_amount'];
        const rows = [headers.join(',')];
        for (const t of transactions || []) {
          rows.push([
            t.id, t.type, t.amount, `"${(t.description || '').replace(/"/g, '""')}"`,
            t.partner?.member_name || '', t.service?.name || '', t.created_at,
            t.hsn_sac_code || '', t.gst_rate || '', t.cgst_amount || '', t.sgst_amount || '', t.igst_amount || ''
          ].join(','));
        }
        return c.text(rows.join('\n'), 200, { 'Content-Type': 'text/csv; charset=utf-8' });
      }

      return c.json({ transactions, count: transactions?.length || 0, exportedAt: new Date().toISOString() });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // Scheduled Compliance Reports
  // ────────────────────────────────────────────────────────────────

  // List scheduled reports
  app.get('/api/v1/organizations/:org_id/scheduled-reports', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('scheduled_reports').select('*').eq('organization_id', orgId).order('created_at', { ascending: false });
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ scheduled: data || [] });
  });

  app.post('/api/v1/organizations/:org_id/scheduled-reports', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const body = await c.req.json();
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data, error } = await db.from('scheduled_reports').insert({
        organization_id: orgId,
        report_type: body.report_type,
        frequency: body.frequency,
        format: body.format || 'json',
        email_to: body.email_to || [],
        is_active: body.is_active !== false,
      }).select().single();

      if (error) throw error;
      try { await logAudit(c, 'create', 'scheduled_report', data.id, null, data); } catch (_) {}
      return c.json({ scheduled: data }, 201);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.patch('/api/v1/organizations/:org_id/scheduled-reports/:reportId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), async (c) => {
    const orgId = c.get('organizationId');
    const reportId = c.req.param('reportId');
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('scheduled_reports').update({ is_active: body.is_active }).eq('id', reportId).eq('organization_id', orgId).select().single();
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    try { await logAudit(c, 'update', 'scheduled_report', reportId, null, { is_active: body.is_active }); } catch (_) {}
    return c.json({ scheduled: data });
  });

  app.delete('/api/v1/organizations/:org_id/scheduled-reports/:reportId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), async (c) => {
    const orgId = c.get('organizationId');
    const reportId = c.req.param('reportId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { error } = await db.from('scheduled_reports').delete().eq('id', reportId).eq('organization_id', orgId);
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    try { await logAudit(c, 'delete', 'scheduled_report', reportId, null, null); } catch (_) {}
    return c.json({ success: true });
  });

  // Report history
  app.get('/api/v1/organizations/:org_id/reports/history', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    try {
      const { data, error } = await db.from('report_history').select('*').eq('organization_id', orgId).order('generated_at', { ascending: false }).limit(50);
      if (error) {
        if (error.code === '42P01' || error.message?.includes('does not exist')) return c.json({ history: [] });
        return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
      }
      return c.json({ history: data || [] });
    } catch (e) {
      return c.json({ history: [] });
    }
  });

  // Manual generate report
  app.post('/api/v1/organizations/:org_id/reports/generate', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const orgId = c.get('organizationId');
      const body = await c.req.json();
      if (!body.report_type || !body.period) {
        return errorResponse(c, 'BAD_REQUEST', { message: 'report_type and period (YYYY-MM) are required' });
      }
      if (!/^\d{4}-\d{2}$/.test(body.period)) {
        return errorResponse(c, 'BAD_REQUEST', { message: 'period must be in YYYY-MM format' });
      }
      const report = await generateComplianceReport(c.env, orgId, body.report_type, body.period);
      return c.json(report);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // Cron: generate scheduled reports
  app.post('/api/v1/cron/generate-reports', async (c) => {
    if (c.req.header('X-Cron-Secret') !== c.env.CRON_SECRET) {
      return errorResponse(c, 'UNAUTHORIZED', { message: 'Unauthorized' });
    }

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: schedules } = await db.from('scheduled_reports').select('*').eq('is_active', true);

    const results = [];
    const { sendEmail } = await import('../utils/email.js');
    for (const schedule of (schedules || [])) {
      const now = new Date();
      const period = now.toISOString().slice(0, 7);
      const report = await generateComplianceReport(c.env, schedule.organization_id, schedule.report_type, period, schedule.id);
      for (const email of schedule.email_to || []) {
        sendEmail(c.env, {
          to: email,
          subject: `Report: ${schedule.report_type}`,
          html: `<p>Your scheduled report "${schedule.report_type}" is ready.</p><p>View it in your dashboard.</p>`
        });
      }
      results.push({ schedule_id: schedule.id, success: !!report });
    }

    return c.json({ generated: results.length });
  });
}

async function generateComplianceReport(env, orgId, reportType, period, scheduledReportId = null) {
  const db = getSupabaseAdmin(env) || getSupabase(env);
  const [year, month] = period.split('-').map(Number);
  const startDate = new Date(year, month - 1, 1).toISOString().slice(0, 10);
  const endDate = new Date(year, month, 0).toISOString().slice(0, 10);

  let data = {};

  if (reportType === 'gstr1' || reportType === 'gstr3b') {
    const { data: txns } = await db.from('transactions').select('*, service:service_id(name)').eq('business_id', orgId).eq('type', 'income').gte('created_at', startDate).lte('created_at', endDate + 'T23:59:59');
    data = { period, transactions: txns || [], totalRevenue: (txns || []).reduce((sum, t) => sum + Number(t.amount || 0), 0), totalTax: (txns || []).reduce((sum, t) => sum + Number(t.cgst_amount || 0) + Number(t.sgst_amount || 0) + Number(t.igst_amount || 0), 0) };
  } else if (reportType === 'tds_summary') {
    const { data: tds } = await db.from('tds_tracking').select('*').eq('organization_id', orgId).gte('created_at', startDate).lte('created_at', endDate + 'T23:59:59');
    data = { period, tds_entries: tds || [], totalTds: (tds || []).reduce((sum, t) => sum + Number(t.tds_amount || 0), 0) };
  } else if (reportType === 'profit_loss') {
    const { data: txns } = await db.from('transactions').select('type, amount, revenue_amount, cost_amount').eq('business_id', orgId).gte('created_at', startDate).lte('created_at', endDate + 'T23:59:59');
    const income = (txns || []).filter(t => t.type === 'income').reduce((sum, t) => sum + Number(t.revenue_amount || t.amount || 0), 0);
    const expenses = (txns || []).filter(t => t.type === 'expense').reduce((sum, t) => sum + Number(t.cost_amount || t.amount || 0), 0);
    data = { period, revenue: income, expenses, profit: income - expenses };
  }

  if (scheduledReportId) {
    await Promise.resolve(db.from('scheduled_reports').update({ last_generated_at: new Date().toISOString() }).eq('id', scheduledReportId)).catch(() => {});
  }

  await Promise.resolve(db.from('report_history').insert({
    organization_id: orgId,
    scheduled_report_id: scheduledReportId,
    report_type: reportType,
    period,
    data,
  })).catch(() => {});

  return data;
}
