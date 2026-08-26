import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';
import { CacheService } from '../utils/cache-service.js';
import { errorResponse, validationErrorResponse } from '../utils/errors.js';
import { logAudit } from '../utils/audit-log.js';
import { OrganizationSchema, OrganizationUpdateSchema, TransactionSchema, InvitePartnerSchema } from '../utils/schemas.js';
import { authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import { toPaise } from '../utils/crypto.js';
import { checkOrgLimit, subscriptionLimitCheck } from '../utils/subscription.js';
import { updateDynamicOwnership } from '../utils/ownership.js';
import { checkBudgetsAfterTransaction } from '../utils/budgets.js';

export function registerBusinessRoutes(app) {

  // ────────────────────────────────────────────────────────────────
  // Organizations V1
  // ────────────────────────────────────────────────────────────────

  app.get('/api/v1/organizations', authMiddleware, async (c) => {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data, error } = await db
      .from('business_members')
      .select('*, business:business_id(id, name, status, subscription_tier, created_at, silent_partner_enabled, shop_enabled)')
      .eq('user_id', user.userId);

    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

    const organizations = data.map(m => ({
      id: m.business.id,
      name: m.business.name,
      status: m.business.status,
      subscriptionTier: m.business.subscription_tier,
      silentPartnerEnabled: m.business.silent_partner_enabled || false,
      shopEnabled: m.business.shop_enabled !== false,
      role: m.role,
      membershipId: m.id,
      joinedAt: m.created_at
    }));

    return c.json({ organizations });
  });

  app.post('/api/v1/organizations', authMiddleware, async (c) => {
    try {
      const user = c.get('user');
      const body = await c.req.json();
      const { name } = OrganizationSchema.parse(body);
      const db = getSupabaseAdmin(c.env);

      if (!db) return errorResponse(c, 'INTERNAL_ERROR', { message: 'SERVER_CONFIG_ERROR' });

      const { data, error } = await db
        .from('businesses')
        .insert({ name, owner_id: user.userId, status: 'active', subscription_tier: 'FREE' })
        .select()
        .single();

      if (error) throw error;

      await db.from('business_members').insert({
        business_id: data.id,
        organization_id: data.id,
        user_id: user.userId,
        member_name: user.name || 'Owner',
        role: 'OWNER',
        ownership_percentage: 100
      });

      return c.json(data, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.get('/api/v1/organizations/:org_id', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const orgId = c.get('organizationId');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const org = c.get('organization');
      if (!org) return errorResponse(c, 'NOT_FOUND', { message: 'Organization not found' });
      const { data: members, error } = await db.from('business_members').select('*').eq('business_id', orgId);
      if (error) throw error;
      org.members = members || [];
      return c.json(org);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.put('/api/v1/organizations/:org_id', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const user = c.get('user');
      const body = await c.req.json();
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { error } = await db
        .from('businesses')
        .update({ ...body, updated_at: new Date().toISOString() })
        .eq('id', c.get('organizationId'));

      if (error) throw error;
      await logAudit(c, 'update_org', 'organization', c.get('organizationId'), null, body);
      return c.json({ success: true });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.delete('/api/v1/organizations/:org_id', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canDeleteOrg'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      await db.from('business_members').delete().eq('business_id', orgId);
      await db.from('transactions').delete().eq('business_id', orgId);
      await db.from('services').delete().eq('business_id', orgId);
      await db.from('businesses').delete().eq('id', orgId);

      await logAudit(c, 'delete_org', 'organization', orgId);
      return c.json({ success: true });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // Members
  // ────────────────────────────────────────────────────────────────

  app.get('/api/v1/organizations/:org_id/members', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: members, error } = await db
      .from('business_members')
      .select('*')
      .eq('business_id', orgId);

    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ members: members || [] });
  });

  app.patch('/api/v1/organizations/:org_id/members/:memberId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const memberId = c.req.param('memberId');
      const body = await c.req.json();
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { error } = await db
        .from('business_members')
        .update({ ...body, updated_at: new Date().toISOString() })
        .eq('id', memberId)
        .eq('business_id', orgId);

      if (error) throw error;
      return c.json({ success: true });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // Transactions
  // ────────────────────────────────────────────────────────────────

  app.get('/api/v1/organizations/:org_id/transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const page = parseInt(c.req.query('page') || '1');
    const limit = parseInt(c.req.query('limit') || '50');
    const offset = (page - 1) * limit;
    const type = c.req.query('type');
    const partnerId = c.req.query('partner_id');
    const startDate = c.req.query('start_date');
    const endDate = c.req.query('end_date');
    const search = c.req.query('search');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const cacheKey = `txns:${orgId}:${page}:${limit}:${type || ''}:${partnerId || ''}:${startDate || ''}:${endDate || ''}:${search || ''}`;

    const cached = await CacheService.get(c, cacheKey);
    if (cached) return c.json(cached);

    let query = db.from('transactions').select('*, partner:partner_id(id, member_name), service:service_id(id, name)', { count: 'exact' }).eq('business_id', orgId).is('deleted_at', null).order('created_at', { ascending: false }).range(offset, offset + limit - 1);

    if (type) query = query.eq('type', type);
    if (partnerId) query = query.eq('partner_id', partnerId);
    if (startDate) query = query.gte('created_at', startDate);
    if (endDate) query = query.lte('created_at', endDate);
    if (search) query = query.ilike('description', `%${search}%`);

    const { data, error, count } = await query;
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

    const result = { transactions: data || [], pagination: { page, limit, total: count || 0, totalPages: Math.ceil((count || 0) / limit) } };
    await CacheService.set(c, cacheKey, result, 30);
    return c.json(result);
  });

  app.get('/api/v1/organizations/:org_id/transactions/:txnId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const txnId = c.req.param('txnId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('transactions').select('*, partner:partner_id(id, member_name), service:service_id(id, name)').eq('id', txnId).eq('business_id', orgId).is('deleted_at', null).single();
    if (error || !data) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });
    return c.json(data);
  });

  app.post('/api/v1/organizations/:org_id/transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c, next) => {
    const limitErr = await subscriptionLimitCheck(c, 'transactions');
    if (limitErr) return limitErr;
    await next();
  }, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const body = await c.req.json();
      const parsed = TransactionSchema.parse(body);
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const amountPaise = parsed.amount_paise || toPaise(parsed.amount);
      const txnData = {
        business_id: orgId,
        organization_id: orgId,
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

      await logAudit(c, 'create', 'transaction', data.id, null, txnData);
      if (parsed.type !== 'settlement') {
        await checkBudgetsAfterTransaction(c.env, orgId, parsed).catch(() => {});
      }

      await updateDynamicOwnership(c, orgId, data).catch(() => {});
      return c.json(data, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.patch('/api/v1/organizations/:org_id/transactions/:txnId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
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
      const { data, error } = await db.from('transactions').update(updateData).eq('id', txnId).eq('business_id', orgId).select('*, partner:partner_id(id, member_name), service:service_id(id, name)').single();
      if (error) throw error;

      await logAudit(c, 'update', 'transaction', txnId, old, data);
      return c.json(data);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.delete('/api/v1/organizations/:org_id/transactions/:txnId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const txnId = c.req.param('txnId');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: old } = await db.from('transactions').select('*').eq('id', txnId).single();
      const { data, error } = await db.from('transactions').update({ deleted_at: new Date().toISOString(), deleted_by: c.get('user').userId }).eq('id', txnId).eq('business_id', orgId).select().single();
      if (error) throw error;

      await logAudit(c, 'delete', 'transaction', txnId, old, data);
      return c.json({ success: true });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.patch('/api/v1/organizations/:org_id/transactions/:txnId/restore', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const txnId = c.req.param('txnId');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data, error } = await db.from('transactions').update({ deleted_at: null, deleted_by: null, updated_at: new Date().toISOString() }).eq('id', txnId).eq('business_id', orgId).select().single();
      if (error) throw error;

      await logAudit(c, 'restore', 'transaction', txnId);
      return c.json(data);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.post('/api/v1/organizations/:org_id/transactions/batch', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c, next) => {
    const limitErr = await subscriptionLimitCheck(c, 'transactions');
    if (limitErr) return limitErr;
    await next();
  }, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const body = await c.req.json();
      const { transactions } = body;
      if (!Array.isArray(transactions) || transactions.length === 0) return errorResponse(c, 'INVALID_INPUT', { message: 'transactions array required' });

      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const enriched = transactions.map(t => ({
        business_id: orgId,
        organization_id: orgId,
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
  });

  // ────────────────────────────────────────────────────────────────
  // E-Invoice / E-Waybill
  // ────────────────────────────────────────────────────────────────

  app.post('/api/v1/organizations/:org_id/transactions/:txn_id/e-invoice', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const txnId = c.req.param('txn_id');
      const body = await c.req.json().catch(() => ({}));
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: transaction } = await db.from('transactions').select('*').eq('id', txnId).eq('business_id', orgId).single();
      if (!transaction) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });

      const einvoice = {
        transaction_id: txnId,
        organization_id: orgId,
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
  });

  app.post('/api/v1/organizations/:org_id/transactions/:txn_id/e-waybill', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const txnId = c.req.param('txn_id');
      const body = await c.req.json();
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const ewaybill = {
        transaction_id: txnId,
        organization_id: orgId,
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
  });

  // ────────────────────────────────────────────────────────────────
  // Services
  // ────────────────────────────────────────────────────────────────

  app.get('/api/v1/organizations/:org_id/services', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('services').select('*').eq('business_id', orgId).order('created_at', { ascending: false });
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ services: data || [] });
  });

  app.get('/api/v1/organizations/:org_id/services/:serviceId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const serviceId = c.req.param('serviceId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('services').select('*').eq('id', serviceId).eq('business_id', orgId).single();
    if (error || !data) return errorResponse(c, 'NOT_FOUND', { message: 'Service not found' });
    return c.json(data);
  });

  app.post('/api/v1/organizations/:org_id/services', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const body = await c.req.json();
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data, error } = await db.from('services').insert({ business_id: orgId, name: body.name }).select().single();
      if (error) throw error;

      await logAudit(c, 'create', 'service', data.id);
      return c.json(data, 201);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.delete('/api/v1/organizations/:org_id/services/:serviceId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const serviceId = c.req.param('serviceId');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { error } = await db.from('services').delete().eq('id', serviceId).eq('business_id', orgId);
      if (error) throw error;

      await logAudit(c, 'delete', 'service', serviceId);
      return c.json({ success: true });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.put('/api/v1/organizations/:org_id/services/:serviceId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const serviceId = c.req.param('serviceId');
      const body = await c.req.json();
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data, error } = await db.from('services').update({ ...body, updated_at: new Date().toISOString() }).eq('id', serviceId).eq('business_id', orgId).select().single();
      if (error) throw error;

      await logAudit(c, 'update', 'service', serviceId);
      return c.json(data);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // GST Config
  // ────────────────────────────────────────────────────────────────

  app.post('/api/v1/organizations/:org_id/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const body = await c.req.json();
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const orgId = c.get('organizationId');

      const { data: existing } = await db.from('organization_gst_config').select('*').eq('organization_id', orgId).maybeSingle();
      let result;
      if (existing) {
        const { data } = await db.from('organization_gst_config').update({ ...body, updated_at: new Date().toISOString() }).eq('organization_id', orgId).select().single();
        result = data;
      } else {
        const { data } = await db.from('organization_gst_config').insert({ organization_id: orgId, ...body }).select().single();
        result = data;
      }
      return c.json(result);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.get('/api/v1/organizations/:org_id/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const orgId = c.get('organizationId');
    const { data } = await db.from('organization_gst_config').select('*').eq('organization_id', orgId).maybeSingle();
    return c.json(data || {});
  });

  // ────────────────────────────────────────────────────────────────
  // Settlements
  // ────────────────────────────────────────────────────────────────

  app.get('/api/v1/organizations/:org_id/settlements/calculate', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const cacheKey = `settlements:${orgId}`;

    const cached = await CacheService.get(c, cacheKey);
    if (cached) return c.json(cached);

    const { data: members } = await db.from('business_members').select('*').eq('organization_id', orgId);
    const { data: txns } = await db.from('transactions').select('*').eq('organization_id', orgId).is('deleted_at', null);

    const allMembers = members || [];
    const activeMembers = allMembers.filter(m => !m.is_silent);
    if (activeMembers.length < 1) return c.json({ income: 0, expense: 0, netProfit: 0, balances: {} });

    const activeOwnershipTotal = activeMembers.reduce((sum, am) => sum + Number(am.ownership_percentage || 0), 0);
    const activeWeight = (am) => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) / activeOwnershipTotal : 1 / activeMembers.length;

    const distributeAmount = (total, mbrs, getWeight) => {
      const totalPaise = Math.round(total * 100);
      const weights = mbrs.map(getWeight);
      const weightSum = weights.reduce((a, b) => a + b, 0) || mbrs.length;
      let distributed = 0;
      const result = {};
      mbrs.forEach((m, i) => {
        const sharePaise = i < mbrs.length - 1 ? Math.floor(totalPaise * weights[i] / weightSum) : totalPaise - distributed;
        result[m.id] = sharePaise / 100;
        distributed += sharePaise;
      });
      return result;
    };

    let income = 0, expense = 0;
    const balances = {};
    allMembers.forEach(m => { balances[m.id] = 0; });

    (txns || []).forEach(t => {
      const amount = Number(t.amount || 0);
      if (t.type === 'income') {
        income += amount;
        const revenue = Number(t.revenue_amount || amount || 0);
        const cost = Number(t.cost_amount || 0);
        const profit = revenue - cost;
        const expensePartner = allMembers.find(m => m.id === t.expense_borne_by);
        const revenuePartner = allMembers.find(m => m.id === t.amount_received_by);
        if (expensePartner && revenuePartner) {
          const expSilent = !!expensePartner.is_silent;
          const revSilent = !!revenuePartner.is_silent;
          if (!expSilent && revSilent) {
            const revDist = distributeAmount(revenue, activeMembers, activeWeight);
            activeMembers.forEach(am => { balances[am.id] += revDist[am.id]; });
            balances[revenuePartner.id] -= revenue;
          } else if (expSilent && revSilent) {
            const profitDist = distributeAmount(profit, activeMembers, activeWeight);
            activeMembers.forEach(am => { balances[am.id] += profitDist[am.id]; });
            balances[revenuePartner.id] -= profit;
          } else if (expSilent && !revSilent) {
            const costDist = distributeAmount(cost, activeMembers, activeWeight);
            activeMembers.forEach(am => { balances[am.id] -= costDist[am.id]; });
            balances[expensePartner.id] += cost;
          }
        } else if (expensePartner && !revenuePartner) {
          const expenseVal = cost > 0 ? cost : amount;
          const ownDist = distributeAmount(expenseVal, allMembers, m => Number(m.ownership_percentage || 0));
          allMembers.forEach(m => {
            if (m.id === expensePartner.id) balances[m.id] += expenseVal - ownDist[m.id];
            else balances[m.id] -= ownDist[m.id];
          });
        } else if (!expensePartner && revenuePartner) {
          if (revenuePartner.is_silent) {
            const revDist = distributeAmount(revenue, activeMembers, activeWeight);
            activeMembers.forEach(am => { balances[am.id] += revDist[am.id]; });
            balances[revenuePartner.id] -= revenue;
          }
        }
      } else if (t.type === 'expense') {
        expense += amount;
        const payerId = t.expense_borne_by || t.partner_id;
        const payer = payerId ? allMembers.find(m => m.id === payerId) : null;
        if (payer) {
          const ownDist = distributeAmount(amount, allMembers, m => Number(m.ownership_percentage || 0));
          allMembers.forEach(m => {
            if (m.id === payer.id) balances[m.id] += amount - ownDist[m.id];
            else balances[m.id] -= ownDist[m.id];
          });
        }
      } else if (t.type === 'investment' && t.partner_id && balances[t.partner_id] !== undefined) {
        balances[t.partner_id] += amount;
      } else if (t.type === 'withdrawal' && t.partner_id && balances[t.partner_id] !== undefined) {
        balances[t.partner_id] -= amount;
      } else if (t.type === 'settlement') {
        if (t.partner_id && balances[t.partner_id] !== undefined) balances[t.partner_id] += amount;
        if (t.amount_received_by && balances[t.amount_received_by] !== undefined) balances[t.amount_received_by] -= amount;
      }
    });

    const result = { income, expense, netProfit: income - expense, balances };
    await CacheService.set(c, cacheKey, result, 30);
    return c.json(result);
  });

  // ────────────────────────────────────────────────────────────────
  // Members (edit, invite partner)
  // ────────────────────────────────────────────────────────────────

  app.post('/api/v1/organizations/:org_id/invite-partner', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const orgId = c.get('organizationId');
      const user = c.get('user');
      const body = InvitePartnerSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      let userId = null;
      if (!body.is_silent) {
        if (!body.email) return errorResponse(c, 'INVALID_INPUT', { message: 'Email is required for non-silent partners' });
        const { data: userRecord } = await db.from('users').select('id').eq('email', body.email).maybeSingle();
        if (userRecord) {
          userId = userRecord.id;
        } else {
          const inviteCode = crypto.randomUUID();
          const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
          const { error: inviteError } = await db.from('organization_invites').insert({ business_id: orgId, organization_id: orgId, code: inviteCode, email: body.email, role: body.role || 'MEMBER', expires_at: expiresAt });
          if (inviteError) return errorResponse(c, 'INTERNAL_ERROR', { message: inviteError.message });

          const origin = new URL(c.req.url).origin;
          const { sendEmail } = await import('../utils/email.js');
          sendEmail(c.env, {
            to: body.email,
            subject: "You've been invited to join a business on Chitragupta",
            html: `<p>You've been invited to join <strong>${c.get('organization').name || 'a business'}</strong> on Chitragupta as ${body.role || 'MEMBER'}.</p><p>Create your account to accept: <a href="${origin}/signup.html?invite=${inviteCode}">${origin}/signup.html?invite=${inviteCode}</a></p>`,
          });

          return c.json({ message: `Invitation sent to ${body.email}. They'll need to create an account to join.`, invited: true }, 201);
        }
      }

      const { data: existingMembers } = await db.from('business_members').select('ownership_percentage').eq('organization_id', orgId);
      const currentTotal = existingMembers?.reduce((sum, m) => sum + Number(m.ownership_percentage), 0) || 0;
      if (currentTotal + Number(body.ownership) > 100) {
        return errorResponse(c, 'INVALID_INPUT', { message: `Adding this partner would make total ownership ${currentTotal + Number(body.ownership)}% (currently ${currentTotal}%). Maximum allowed is 100%.` });
      }

      const { data, error } = await db.from('business_members').insert({
        business_id: orgId, user_id: userId,
        member_name: body.partnerName, role: body.role || 'MEMBER',
        ownership_percentage: body.ownership, is_silent: body.is_silent || false,
        gstin: body.gstin || null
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

      return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json(data);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // Reports
  // ────────────────────────────────────────────────────────────────

  app.get('/api/v1/organizations/:org_id/reports/partner-summary', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const cacheKey = `partner-summary:${orgId}`;

    const cached = await CacheService.get(c, cacheKey);
    if (cached) return c.json(cached);

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: members } = await db.from('business_members').select('id, member_name, ownership_percentage').eq('business_id', orgId);
    const { data: transactions } = await db.from('transactions').select('*').eq('business_id', orgId).is('deleted_at', null);

    const startOfYear = new Date(new Date().getFullYear(), 0, 1).toISOString();
    const ytdTransactions = transactions.filter(t => t.created_at >= startOfYear);

    let ytdIncome = 0, ytdExpenses = 0, ytdInvestments = 0, ytdWithdrawals = 0;
    ytdTransactions.forEach(t => {
      const amount = Number(t.amount);
      if (t.type === 'income') ytdIncome += amount;
      else if (t.type === 'expense') ytdExpenses += amount;
      else if (t.type === 'investment') ytdInvestments += amount;
      else if (t.type === 'withdrawal') ytdWithdrawals += amount;
    });

    const ytdNetProfit = ytdIncome - ytdExpenses + ytdInvestments - ytdWithdrawals;

    const partnerBreakdown = (members || []).map(member => {
      const totalInvested = transactions.filter(t => t.type === 'investment' && t.partner_id === member.id).reduce((sum, t) => sum + Number(t.amount), 0);
      const totalWithdrawn = transactions.filter(t => t.type === 'withdrawal' && t.partner_id === member.id).reduce((sum, t) => sum + Number(t.amount), 0);
      const netShare = ytdNetProfit * (member.ownership_percentage / 100);
      return { ...member, totalInvested, totalWithdrawn, netShare, netEquity: totalInvested - totalWithdrawn + netShare };
    });

    const result = { ytdIncome, ytdExpenses, ytdNetProfit, partners: partnerBreakdown };
    await CacheService.set(c, cacheKey, result, 60);
    return c.json(result);
  });

  app.get('/api/v1/organizations/:org_id/reports/profit-loss', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const startDate = c.req.query('start_date') || new Date(new Date().getFullYear(), 0, 1).toISOString().split('T')[0];
    const endDate = c.req.query('end_date') || new Date().toISOString().split('T')[0];
    const groupBy = c.req.query('group_by') || 'month';

    const { data: transactions } = await db
      .from('transactions')
      .select('*')
      .eq('business_id', orgId)
      .is('deleted_at', null)
      .gte('created_at', startDate)
      .lte('created_at', endDate + 'T23:59:59.999Z');

    const incomeMap = {}, expenseMap = {};
    for (const t of transactions || []) {
      const amount = Number(t.amount);
      let period;
      const d = new Date(t.created_at);
      if (groupBy === 'month') period = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      else if (groupBy === 'quarter') period = `${d.getFullYear()}-Q${Math.ceil((d.getMonth() + 1) / 3)}`;
      else if (groupBy === 'year') period = `${d.getFullYear()}`;
      else period = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

      if (t.type === 'income') incomeMap[period] = (incomeMap[period] || 0) + amount;
      else if (t.type === 'expense') expenseMap[period] = (expenseMap[period] || 0) + amount;
    }

    const periods = [...new Set([...Object.keys(incomeMap), ...Object.keys(expenseMap)])].sort();
    const data = periods.map(p => ({
      period: p, income: incomeMap[p] || 0, expense: expenseMap[p] || 0, profit: (incomeMap[p] || 0) - (expenseMap[p] || 0)
    }));

    const totals = { income: Object.values(incomeMap).reduce((a, b) => a + b, 0), expense: Object.values(expenseMap).reduce((a, b) => a + b, 0) };
    return c.json({ data, totals, period: { start: startDate, end: endDate, groupBy } });
  });

  app.post('/api/v1/organizations/:org_id/custom-reports', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const orgId = c.get('organizationId');
      const body = await c.req.json();
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const filters = body.filters || {};
      let query = db.from('transactions').select('*, partner:partner_id(id, member_name), service:service_id(id, name)').eq('business_id', orgId).is('deleted_at', null);

      if (filters.dateRange?.start) query = query.gte('created_at', filters.dateRange.start);
      if (filters.dateRange?.end) query = query.lte('created_at', filters.dateRange.end);
      if (filters.types?.length) query = query.in('type', filters.types);
      if (filters.partners?.length) query = query.in('partner_id', filters.partners);
      if (filters.services?.length) query = query.in('service_id', filters.services);

      const { data: transactions } = await query;
      const groupBy = body.groupBy || 'none';
      let reportData = [];

      if (groupBy === 'partner') {
        const grouped = {};
        for (const t of transactions || []) {
          const key = t.partner?.member_name || 'Unassigned';
          if (!grouped[key]) grouped[key] = { partner: key, count: 0, total: 0, transactions: [] };
          grouped[key].count++; grouped[key].total += Number(t.amount);
          grouped[key].transactions.push(t);
        }
        reportData = Object.values(grouped);
      } else if (groupBy === 'service') {
        const grouped = {};
        for (const t of transactions || []) {
          const key = t.service?.name || 'No Service';
          if (!grouped[key]) grouped[key] = { service: key, count: 0, total: 0 };
          grouped[key].count++; grouped[key].total += Number(t.amount);
        }
        reportData = Object.values(grouped);
      } else if (groupBy === 'month') {
        const grouped = {};
        for (const t of transactions || []) {
          const d = new Date(t.created_at);
          const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
          if (!grouped[key]) grouped[key] = { month: key, count: 0, total: 0 };
          grouped[key].count++; grouped[key].total += Number(t.amount);
        }
        reportData = Object.values(grouped).sort((a, b) => a.month.localeCompare(b.month));
      } else if (groupBy === 'type') {
        const grouped = {};
        for (const t of transactions || []) {
          if (!grouped[t.type]) grouped[t.type] = { type: t.type, count: 0, total: 0 };
          grouped[t.type].count++; grouped[t.type].total += Number(t.amount);
        }
        reportData = Object.values(grouped);
      } else {
        reportData = transactions;
      }

      return c.json({ filters, groupBy: body.groupBy, total: transactions?.length || 0, data: reportData });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // Subscription
  // ────────────────────────────────────────────────────────────────

  app.get('/api/v1/organizations/:org_id/subscription', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const org = c.get('organization');
    const result = await checkOrgLimit(c.env, orgId, 'transactions');
    const memberResult = await checkOrgLimit(c.env, orgId, 'members');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: pricing } = await db.from('subscription_pricing').select('*').order('tier').order('billing_cycle');

    const plans = pricing ? [
      { tier: 'FREE', name: 'Free', maxTransactions: 100, maxMembers: 5, features: ['Reports', 'CSV Import', 'GST Compliance', 'API Access'], monthly: 0, annual: 0 },
      { tier: 'STARTER', name: 'Starter', maxTransactions: 1000, maxMembers: 10, features: ['Everything in Free', 'TDS Compliance', 'Priority Support'], monthly: 499, annual: 4999 },
      { tier: 'PRO', name: 'Pro', maxTransactions: -1, maxMembers: -1, features: ['Everything in Starter', 'Dedicated Support', 'White Label'], monthly: 1499, annual: 14999 },
    ] : [];

    return c.json({
      tier: result.tier,
      usage: { transactions: result.current, members: memberResult.current },
      limits: { transactions: result.max, members: memberResult.max },
      plans, pricing: pricing || [],
    });
  });

  app.post('/api/v1/organizations/:org_id/subscription/upgrade', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const body = await c.req.json();
      const targetTier = body.tier?.toUpperCase();

      if (!['FREE', 'STARTER', 'PRO'].includes(targetTier)) {
        return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid tier. Choose FREE, STARTER, or PRO.' });
      }

      const org = c.get('organization');
      const currentTier = org.subscription_tier;
      if (currentTier === targetTier) return errorResponse(c, 'INVALID_INPUT', { message: `Already on ${targetTier} plan.` });

      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data, error } = await db.from('businesses').update({ subscription_tier: targetTier }).eq('id', orgId).select().single();
      if (error) throw error;

      await db.from('subscription_events').insert({
        business_id: orgId, from_tier: currentTier, to_tier: targetTier,
        reason: body.reason || 'manual_upgrade', created_by: c.get('user')?.userId,
      }).catch(() => {});

      return c.json({ message: `Upgraded to ${targetTier}`, tier: targetTier, previousTier: currentTier });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // Sync Check
  // ────────────────────────────────────────────────────────────────

  app.get('/api/v1/organizations/:org_id/sync-check', authMiddleware, organizationContextMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const [txns, members, services] = await Promise.all([
      db.from('transactions').select('id, updated_at').eq('business_id', orgId).order('updated_at', { ascending: false }).limit(1),
      db.from('business_members').select('id, updated_at').eq('business_id', orgId).order('updated_at', { ascending: false }).limit(1),
      db.from('services').select('id, updated_at').eq('business_id', orgId).order('updated_at', { ascending: false }).limit(1),
    ]);

    const parts = [txns.data?.[0]?.updated_at || '', members.data?.[0]?.updated_at || '', services.data?.[0]?.updated_at || ''];
    const hash = btoa(parts.join('|'));

    return c.json({ hash, changes: { transactions: txns.data?.length > 0, partners: members.data?.length > 0, services: services.data?.length > 0 } });
  });
}
