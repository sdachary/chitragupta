import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';
import { CacheService } from '../utils/cache-service.js';
import { errorResponse, validationErrorResponse } from '../utils/errors.js';
import { logAudit } from '../utils/audit-log.js';
import { securityHeaders } from '../utils/security-headers.js';
import { TDS_RATES, KarmaTransactionSchema, KarmaPayoutSchema, AssetSchema, RegisterSchema, UpdateProfileSchema, OrgInviteSchema } from '../utils/schemas.js';
import { authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import { toPaise, fromPaise } from '../utils/crypto.js';
import { subscriptionLimitCheck } from '../utils/subscription.js';
import { z } from 'zod';

export function registerUserRoutes(app) {
  // ════════════════════════════════════════════════════════════════════════
  // TWO-FACTOR AUTHENTICATION
  // ════════════════════════════════════════════════════════════════════════

  function base32Encode(buffer) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = 0, value = 0, output = '';
    for (const byte of buffer) {
      value = (value << 8) | byte;
      bits += 8;
      while (bits >= 5) {
        output += alphabet[(value >>> (bits - 5)) & 31];
        bits -= 5;
      }
    }
    if (bits > 0) output += alphabet[(value << (5 - bits)) & 31];
    return output;
  }

  async function generateTOTP(secret, timeStep = 30) {
    const counter = Math.floor(Date.now() / 1000 / timeStep);
    const counterBuf = new ArrayBuffer(8);
    const view = new DataView(counterBuf);
    view.setBigUint64(0, BigInt(counter), false);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const hmac = await crypto.subtle.sign('HMAC', key, counterBuf);
    const hmacArr = new Uint8Array(hmac);
    const offset = hmacArr[hmacArr.length - 1] & 0xf;
    const binary = ((hmacArr[offset] & 0x7f) << 24) | ((hmacArr[offset + 1] & 0xff) << 16) | ((hmacArr[offset + 2] & 0xff) << 8) | (hmacArr[offset + 3] & 0xff);
    return String(binary % 1000000).padStart(6, '0');
  }

  app.post('/api/v1/auth/2fa/setup', authMiddleware, async (c) => {
    try {
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const randomBytes = new Uint8Array(20);
      crypto.getRandomValues(randomBytes);
      const secret = base32Encode(randomBytes);
      const email = user.email || 'user@chitragupta.app';
      const otpauth = `otpauth://totp/Chitragupta:${encodeURIComponent(email)}?secret=${secret}&issuer=Chitragupta&algorithm=SHA1&digits=6&period=30`;

      const { data, error } = await db.from('user_totp_secrets').upsert({
        user_id: user.userId, secret, is_enabled: false
      }, { onConflict: 'user_id' }).select().single();
      if (error) throw error;

      try { await logAudit(c, 'create', 'two_factor', user.userId, null, { is_enabled: false }); } catch (_) {}
      return c.json({ secret, otpauth_url: otpauth });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.post('/api/v1/auth/2fa/verify', authMiddleware, async (c) => {
    try {
      const user = c.get('user');
      const { code } = await c.req.json();
      if (!code || !/^\d{6}$/.test(code)) return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid code format' });

      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data: record } = await db.from('user_totp_secrets').select('*').eq('user_id', user.userId).single();
      if (!record) return errorResponse(c, 'INVALID_INPUT', { message: '2FA not set up' });

      const expected = await generateTOTP(record.secret);
      if (code !== expected) return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid code' });

      await db.from('user_totp_secrets').update({ is_enabled: true }).eq('user_id', user.userId);
      try { await logAudit(c, 'update', 'two_factor', user.userId, null, { is_enabled: true }); } catch (_) {}
      return c.json({ message: '2FA enabled successfully' });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.post('/api/v1/auth/2fa/disable', authMiddleware, async (c) => {
    try {
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { code } = await c.req.json();
      if (!code || !/^\d{6}$/.test(code)) return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid code format' });

      const { data: record } = await db.from('user_totp_secrets').select('*').eq('user_id', user.userId).single();
      if (!record) return errorResponse(c, 'INVALID_INPUT', { message: '2FA not set up' });

      const expected = await generateTOTP(record.secret);
      if (code !== expected) return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid code' });

      await db.from('user_totp_secrets').delete().eq('user_id', user.userId);
      try { await logAudit(c, 'delete', 'two_factor', user.userId, null, null); } catch (_) {}
      return c.json({ message: '2FA disabled' });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.get('/api/v1/auth/2fa/status', authMiddleware, async (c) => {
    try {
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data } = await db.from('user_totp_secrets').select('is_enabled').eq('user_id', user.userId).maybeSingle();
      return c.json({ enabled: !!data?.is_enabled });
    } catch { return c.json({ enabled: false }); }
  });

  // ════════════════════════════════════════════════════════════════════════
  // RECONCILIATION TOOLS
  // ════════════════════════════════════════════════════════════════════════

  app.get('/api/v1/organizations/:org_id/reconciliation', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.req.param('org_id');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    try {
      const issues = [];

      // 1. Check for transactions with missing organization_id
      const { data: orphanTxns } = await db.from('transactions').select('id').is('organization_id', null).is('deleted_at', null);
      if (orphanTxns?.length) issues.push({ type: 'orphan_transactions', severity: 'high', message: `${orphanTxns.length} transactions have no organization` });

      // 2. Check partner investment vs withdrawal consistency
      const { data: members } = await db.from('business_members').select('id, member_name, user_id').eq('organization_id', orgId);
      for (const member of members || []) {
        const { data: investments } = await db.from('transactions').select('amount').eq('organization_id', orgId).eq('type', 'investment').eq('partner_id', member.id).is('deleted_at', null);
        const { data: withdrawals } = await db.from('transactions').select('amount').eq('organization_id', orgId).eq('type', 'withdrawal').eq('partner_id', member.id).is('deleted_at', null);
        const totalInv = (investments || []).reduce((s, t) => s + Number(t.amount), 0);
        const totalWth = (withdrawals || []).reduce((s, t) => s + Number(t.amount), 0);
        if (totalWth > totalInv) {
          issues.push({ type: 'negative_equity', severity: 'medium', message: `${member.member_name} withdrew ₹${(totalWth - totalInv).toFixed(2)} more than invested` });
        }
      }

      // 3. Check ownership percentages sum to 100
      const totalOwnership = (members || []).reduce((s, m) => s + Number(m.ownership_percentage), 0);
      if (Math.abs(totalOwnership - 100) > 0.01) {
        issues.push({ type: 'ownership_mismatch', severity: 'high', message: `Total ownership is ${totalOwnership}%, expected 100%` });
      }

      // 4. Check for negative amounts in income/expense
      const { data: negativeTxns } = await db.from('transactions').select('id, amount, type').eq('organization_id', orgId).lt('amount', 0).is('deleted_at', null);
      if (negativeTxns?.length) issues.push({ type: 'negative_amounts', severity: 'low', message: `${negativeTxns.length} transactions have negative amounts` });

      // 5. Check for unregistered GST transactions if GST enabled
      const { data: gstConfig } = await db.from('organization_gst_config').select('*').eq('organization_id', orgId).single();
      if (gstConfig?.is_registered) {
        const { data: noGstTxns } = await db.from('transactions').select('id').eq('organization_id', orgId).eq('type', 'income').is('hsn_sac_code', null).is('deleted_at', null);
        if (noGstTxns?.length > 5) issues.push({ type: 'missing_gst_info', severity: 'low', message: `${noGstTxns.length} income transactions missing HSN/SAC codes` });
      }

      return c.json({ issues, total: issues.length, healthy: issues.length === 0 });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ════════════════════════════════════════════════════════════════════════
  // BUDGETS API
  // ════════════════════════════════════════════════════════════════════════

  const BudgetSchema = z.object({
    name: z.string().min(1, 'Budget name is required'),
    type: z.enum(['monthly', 'quarterly', 'yearly', 'custom']),
    category: z.enum(['expense', 'income', 'investment']),
    limit_amount: z.number().positive('Limit must be positive'),
    alert_thresholds: z.array(z.number().min(0).max(100)).optional(),
    alert_channels: z.array(z.enum(['in_app', 'email'])).optional(),
    start_date: z.string(),
    end_date: z.string(),
    partner_id: z.string().uuid().optional()
  });

  app.post('/api/v1/organizations/:org_id/budgets', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.req.param('org_id');
      const body = BudgetSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data, error } = await db.from('budgets').insert({
        organization_id: orgId,
        name: body.name,
        category: body.category,
        limit_amount: body.limit_amount,
      }).select().single();
      if (error) throw error;
      try { await logAudit(c, 'create', 'budget', data.id, null, data); } catch (_) {}
      return c.json(data, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.get('/api/v1/organizations/:org_id/budgets', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.req.param('org_id');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('budgets').select('*').eq('organization_id', orgId).order('created_at', { ascending: false });
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

    const budgetsWithSpent = await Promise.all((data || []).map(async (budget) => {
      const { data: txnData } = await db.from('transactions').select('amount')
        .eq('organization_id', orgId)
        .eq('type', budget.category === 'expense' ? 'expense' : budget.category === 'income' ? 'income' : 'investment')
        .is('deleted_at', null)
        .gte('created_at', budget.start_date)
        .lte('created_at', budget.end_date + 'T23:59:59')
        .eq('partner_id', budget.partner_id || 'not.is');

      const spent = txnData?.reduce((sum, t) => sum + Number(t.amount), 0) || 0;
      return { ...budget, current_spent: spent };
    }));

    return c.json(budgetsWithSpent);
  });

  app.put('/api/v1/organizations/:org_id/budgets/:budgetId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const budgetId = c.req.param('budgetId');
      const body = BudgetSchema.partial().parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const updateData = { updated_at: new Date().toISOString() };
      if (body.name !== undefined) updateData.name = body.name;
      if (body.category !== undefined) updateData.category = body.category;
      if (body.limit_amount !== undefined) updateData.limit_amount = body.limit_amount;
      const { data, error } = await db.from('budgets').update(updateData).eq('id', budgetId).select().single();
      if (error) throw error;
      try { await logAudit(c, 'update', 'budget', budgetId, null, data); } catch (_) {}
      return c.json(data);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.get('/api/v1/organizations/:org_id/budgets/:budgetId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.req.param('org_id');
    const budgetId = c.req.param('budgetId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('budgets').select('*').eq('id', budgetId).eq('organization_id', orgId).single();
    if (error || !data) return errorResponse(c, 'NOT_FOUND', { message: 'Budget not found' });
    return c.json(data);
  });

  app.get('/api/v1/organizations/:org_id/budgets/:budgetId/status', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const budgetId = c.req.param('budgetId');
    const orgId = c.req.param('org_id');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: budget, error } = await db.from('budgets').select('*').eq('id', budgetId).single();
    if (error || !budget) return errorResponse(c, 'NOT_FOUND', { message: 'Budget not found' });

    const { data: txns } = await db.from('transactions').select('amount')
      .eq('organization_id', orgId)
      .eq('type', budget.category === 'expense' ? 'expense' : budget.category === 'income' ? 'income' : 'investment')
      .is('deleted_at', null)
      .gte('created_at', budget.start_date)
      .lte('created_at', budget.end_date + 'T23:59:59');

    const currentSpent = txns?.reduce((sum, t) => sum + Number(t.amount), 0) || 0;
    const percentage = (currentSpent / Number(budget.limit_amount)) * 100;
    const remaining = Number(budget.limit_amount) - currentSpent;

    const { data: alerts } = await db.from('budget_alerts').select('*').eq('budget_id', budgetId).order('threshold', { ascending: true });

    return c.json({
      budget_id: budget.id,
      name: budget.name,
      limit: Number(budget.limit_amount),
      current_spent: currentSpent,
      percentage: Math.round(percentage * 100) / 100,
      remaining: remaining < 0 ? 0 : remaining,
      is_exceeded: percentage >= 100,
      alerts: alerts || []
    });
  });

  app.get('/api/v1/organizations/:org_id/budgets/alerts', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.req.param('org_id');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('budget_alerts')
      .select('*, budget:budget_id(name, category, limit_amount)')
      .eq('organization_id', orgId)
      .eq('is_dismissed', false)
      .order('id', { ascending: false });
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json(data || []);
  });

  app.put('/api/v1/organizations/:org_id/budgets/alerts/:alertId/read', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const alertId = c.req.param('alertId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('budget_alerts').update({ is_read: true }).eq('id', alertId).select().single();
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json(data);
  });

  app.put('/api/v1/organizations/:org_id/budgets/alerts/:alertId/dismiss', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const alertId = c.req.param('alertId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('budget_alerts').update({ is_dismissed: true }).eq('id', alertId).select().single();
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json(data);
  });

  // ════════════════════════════════════════════════════════════════════════
  // AUDIT LOGS API
  // ════════════════════════════════════════════════════════════════════════

  app.get('/api/v1/organizations/:org_id/audit-logs', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const action = c.req.query('action');
    const entity = c.req.query('entity');
    const startDate = c.req.query('start_date');
    const endDate = c.req.query('end_date');
    const limit = parseInt(c.req.query('limit')) || 100;
    const offset = parseInt(c.req.query('offset')) || 0;

    let query = db.from('audit_logs').select('*', { count: 'exact' }).eq('organization_id', orgId).order('created_at', { ascending: false }).range(offset, offset + limit - 1);

    if (action) query = query.eq('action', action);
    if (entity) query = query.eq('entity_type', entity);
    if (startDate) query = query.gte('created_at', startDate);
    if (endDate) query = query.lte('created_at', endDate + 'T23:59:59');

    const { data, error, count } = await query;
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

    const { data: users } = await db.from('users').select('id, email, name').in('id', (data || []).map(l => l.user_id));
    const userMap = new Map((users || []).map(u => [u.id, u]));

    const logs = (data || []).map(log => ({
      id: log.id,
      action: log.action,
      entity_type: log.entity_type,
      entity_id: log.entity_id,
      old_values: log.old_values,
      new_values: log.new_values,
      ip_address: log.ip_address,
      user_agent: log.user_agent,
      created_at: log.created_at,
      user: userMap.get(log.user_id) || null
    }));

    return c.json({ logs, total: count, limit, offset });
  });

  // ════════════════════════════════════════════════════════════════════════
  // USER & CLIENT MANAGEMENT
  // ════════════════════════════════════════════════════════════════════════

  // Register as merchant in Chitragupta (for financial tracking)
  app.post('/api/v1/users/register', async (c) => {
    try {
      const body = RegisterSchema.parse(await c.req.json());
      const { email, phone, name } = body;
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    // Check if user already exists
    const { data: existing } = await db.from('users')
      .select('id, organization_id, role, name, email')
      .eq('email', email)
      .maybeSingle();

    let user;
    let isNewUser = false;

    if (existing) {
      // User exists - return profile
      user = existing;
    } else {
      // Create new merchant user
      isNewUser = true;
      const { data: newUser, error } = await db.from('users').insert({
        email,
        phone,
        name: name || email.split('@')[0],
      }).select().single();

      if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });
      user = newUser;
    }

    return c.json({
      success: true,
      is_new: isNewUser,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        organization_id: user.organization_id,
        role: user.role
      },
      message: isNewUser
        ? 'Welcome to Chitragupta! Track all your finances in one place.'
        : 'Welcome back!'
    });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // Get user profile
  app.get('/api/v1/users/me', authMiddleware, async (c) => {
    const authUser = c.get('user');
    const userId = authUser.userId;
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: user, error } = await db.from('users')
      .select('*')
      .eq('id', userId)
      .single();

    if (error || !user) {
      return errorResponse(c, 'NOT_FOUND', { message: 'User not found' });
    }

    return c.json({
      id: user.id,
      email: user.email,
      name: user.name,
      business_name: user.business_name,
      phone: user.phone,
      user_type: user.user_type,
      status: user.status,
      created_at: user.created_at
    });
  });

  // Update user profile
  app.patch('/api/v1/users/me', authMiddleware, async (c) => {
    try {
      const userId = c.get('user');
      const body = UpdateProfileSchema.parse(await c.req.json());
      const db = getSupabase(c.env);

      const updates = {};
      if (body.name !== undefined) updates.name = body.name;
      if (body.phone !== undefined) updates.phone = body.phone;
      if (body.upi_id !== undefined) updates.upi_id = body.upi_id;
      if (body.pan !== undefined) updates.pan = body.pan;

      const { data, error } = await db.from('users')
        .update(updates)
        .eq('id', userId)
        .select()
        .single();

      if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

      try { await logAudit(c, 'update', 'user_settings', userId, null, updates); } catch (_) {}
      return c.json({ success: true, user: data });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // List users under MY organization (for the org owner/admin)
  app.get('/api/v1/org/users', authMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabase(c.env);

    // Get all users belonging to this organization
    const { data: users, error } = await db.from('users')
      .select('id, email, name, phone, user_type, status, created_at, upi_id')
      .eq('organization_id', orgId);

    if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

    // Group by type
    const providers = users?.filter(u => u.user_type === 'karma_provider') || [];
    const clients = users?.filter(u => u.user_type === 'vishwakarma_client') || [];

    // Calculate stats
    const providerStats = await calculateProviderStats(providers, db);
    const clientStats = await calculateClientStats(clients, db);

    return c.json({
      organization_id: orgId,
      total: users?.length || 0,
      providers: {
        count: providers.length,
        ...providerStats
      },
      clients: {
        count: clients.length,
        ...clientStats
      },
      users: users
    });
  });

  // Helper: Calculate provider stats
  async function calculateProviderStats(providers, db) {
    if (!providers?.length) return { total_earnings: 0, active: 0 };

    const earnings = providers.reduce((sum, p) => {
      // Would query actual earnings - simplified for now
      return sum + (p.total_earnings || 0);
    }, 0);

    const active = providers.filter(p => p.status === 'active').length;

    return {
      total_earnings: earnings,
      active,
      inactive: providers.length - active
    };
  }

  // Helper: Calculate client stats
  async function calculateClientStats(clients, db) {
    if (!clients?.length) return { total_spent: 0, active: 0 };

    const spent = clients.reduce((sum, c) => {
      return sum + (c.total_spent || 0);
    }, 0);

    const active = clients.filter(c => c.status === 'active').length;

    return {
      total_spent: spent,
      active,
      inactive: clients.length - active
    };
  }

  // Invite user to join my organization
  app.post('/api/v1/org/invite', authMiddleware, async (c) => {
    try {
      const orgId = c.get('organizationId');
      const body = OrgInviteSchema.parse(await c.req.json());
      const { email, user_type } = body;
      const db = getSupabase(c.env);

      const { data: existing } = await db.from('users')
        .select('id, organization_id')
        .eq('email', email)
        .single();

      let userId;

      if (existing) {
        if (existing.organization_id) {
          return errorResponse(c, 'INVALID_INPUT', { message: 'User already belongs to another organization' });
        }
        await db.from('users').update({ organization_id: orgId }).eq('id', existing.id);
        userId = existing.id;
        try { await logAudit(c, 'update', 'member', existing.id, null, { organization_id: orgId }); } catch (_) {}
      } else {
        const inviteToken = crypto.randomUUID();
        const { data: invite, error } = await db.from('user_invites').insert({
          organization_id: orgId,
          email,
          user_type,
          invite_token: inviteToken,
          expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
        }).select().single();

        if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

        try { await logAudit(c, 'invite', 'member', invite.id, null, { email, user_type }); } catch (_) {}
        return c.json({
          success: true,
          invite_sent: true,
          invite_token: inviteToken,
          message: `Invitation sent to ${email}`
        });
      }

      return c.json({ success: true, user_linked: true });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // GDPR / CCPA Compliance Endpoints
  // ────────────────────────────────────────────────────────────────

  // Export all user data (GDPR right to access)
  app.get('/api/v1/users/me/export', authMiddleware, async (c) => {
    try {
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: profile } = await db.from('users').select('*').eq('id', user.userId).single();
      const { data: memberships } = await db.from('business_members').select('*, business:business_id(*)').eq('user_id', user.userId);
      const { data: transactions } = await db.from('transactions').select('*').in('business_id', memberships?.map(m => m.business_id) || []);
      const { data: auditLogs } = await db.from('audit_logs').select('*').eq('user_id', user.userId);

      return c.json({
        exportedAt: new Date().toISOString(),
        user: profile,
        memberships,
        transactions,
        auditLogs
      });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // Deprecated — DPDP-compliant account deletion with 48h delay / data export via /api/v1/dpdp/erasure
  app.delete('/api/v1/users/me', authMiddleware, async (c) => {
    return c.json({
      error: 'DEPRECATED_ENDPOINT',
      message: 'Please use POST /api/v1/dpdp/erasure for DPDP-compliant account deletion with 48-hour delay and data export.'
    }, 400);
  });

  // ────────────────────────────────────────────────────────────────
  // Monitoring Endpoints
  // ────────────────────────────────────────────────────────────────

  // Recent errors for monitoring view
  app.get('/api/v1/organizations/:org_id/monitoring/errors', authMiddleware, organizationContextMiddleware, async (c) => {
    try {
      const orgId = c.get('organizationId');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { data, error } = await db.from('error_logs').select('*').eq('organization_id', orgId).gte('created_at', since).order('created_at', { ascending: false }).limit(20);
      if (error) return c.json({ count: 0, errors: [] });
      return c.json({ count: data?.length || 0, errors: data || [] });
    } catch (e) {
      return c.json({ count: 0, errors: [] });
    }
  });

  // Deactivate user
  app.delete('/api/v1/users/:userId', authMiddleware, async (c) => {
    const userId = c.req.param('userId');
    const db = getSupabase(c.env);

    const { error } = await db.from('users')
      .update({ status: 'deactivated' })
      .eq('id', userId);

    if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

    try { await logAudit(c, 'delete', 'user', userId, null, { status: 'deactivated' }); } catch (_) {}
    return c.json({ success: true, message: 'User deactivated' });
  });

  // ════════════════════════════════════════════════════════════════════════
  // FRONTEND SERVING
  // ════════════════════════════════════════════════════════════════════════

  // ════════════════════════════════════════════════════════════════════════
  // KARMA & VISHWAKARMA INTEGRATION ENDPOINTS
  // ════════════════════════════════════════════════════════════════════════

  // Record a compute transaction from Karma
  app.post('/api/v1/karma/transaction', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const limitErr = await subscriptionLimitCheck(c, 'transactions');
      if (limitErr) return limitErr;
      const body = KarmaTransactionSchema.parse(await c.req.json());
      const { task_id, task_type, amount, worker_id, completed_at } = body;
      const orgId = c.get('organizationId');
      const db = getSupabase(c.env);

      const { data, error } = await db.from('transactions').insert({
        organization_id: orgId,
        type: 'income',
        category: 'compute',
        description: `Karma Task #${task_id} - ${task_type}`,
        amount: amount,
        date: completed_at || new Date().toISOString(),
        metadata: JSON.stringify({ task_id, worker_id, source: 'karma' })
      }).select().single();

      if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

      const gstRate = 0.18;
      const gstAmount = amount * gstRate;

      return c.json({
        success: true,
        transaction: data,
        tax: {
          cgst: gstAmount / 2,
          sgst: gstAmount / 2,
          total: gstAmount
        }
      });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.post('/api/v1/karma/payout', authMiddleware, async (c) => {
    try {
      const body = KarmaPayoutSchema.parse(await c.req.json());
      const { worker_id, amount, upi_id, task_id } = body;
      const orgId = c.get('organizationId');
      const db = getSupabase(c.env);

      const { data, error } = await db.from('transactions').insert({
        organization_id: orgId,
        type: 'payout',
        category: 'compute',
        description: `Payout Worker #${worker_id}`,
        amount: -amount,
        partner_id: worker_id,
        metadata: JSON.stringify({ upi_id, task_id, source: 'karma' })
      }).select().single();

      if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

      const tdsThreshold = 30000;
      const tdsRate = 0.10;
      const tdsApplicable = amount > tdsThreshold;

      return c.json({
        success: true,
        transaction: data,
        tds: {
          applicable: tdsApplicable,
          amount: tdsApplicable ? amount * tdsRate : 0,
          threshold: tdsThreshold
        }
      });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // Get tax summary for ITR
  app.get('/api/v1/karma/tax-summary', authMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabase(c.env);

    // Get all compute transactions for the year
    const { data: transactions } = await db.from('transactions')
      .select('*')
      .eq('organization_id', orgId)
      .eq('category', 'compute')
      .is('deleted_at', null)
      .gte('date', new Date(new Date().getFullYear(), 0, 1).toISOString());

    let totalIncome = 0;
    let totalPayout = 0;
    let totalGst = 0;
    let totalTds = 0;

    if (transactions) {
      transactions.forEach(t => {
        if (t.type === 'income') {
          totalIncome += Number(t.amount);
          totalGst += Number(t.amount) * 0.18;
        } else if (t.type === 'payout') {
          totalPayout += Math.abs(Number(t.amount));
          totalTds += Math.abs(Number(t.amount)) * 0.10;
        }
      });
    }

    return c.json({
      financial_year: new Date().getFullYear(),
      income: totalIncome,
      payouts: totalPayout,
      gst_collected: totalGst,
      tds_deducted: totalTds,
      net_profit: totalIncome - totalPayout,
      transactions_count: transactions?.length || 0
    });
  });

  // Record Vishwakarma infrastructure cost
  app.post('/api/v1/vishwakarma/asset', authMiddleware, async (c) => {
    try {
      const body = AssetSchema.parse(await c.req.json());
      const { asset_id, asset_type, cost, depreciation_rate, purchase_date } = body;
      const orgId = c.get('organizationId');
      const db = getSupabase(c.env);

      const { data, error } = await db.from('transactions').insert({
        organization_id: orgId,
        type: 'asset',
        category: 'infrastructure',
        description: `Vishwakarma: ${asset_type}`,
        amount: -cost,
        metadata: JSON.stringify({ asset_id, asset_type, depreciation_rate, purchase_date })
      }).select().single();

      if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

      return c.json({ success: true, asset: data });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // Get combined report for compliance
  app.get('/api/v1/compliance/report', authMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabase(c.env);

    const { data: txns } = await db.from('transactions')
      .select('*')
      .eq('organization_id', orgId)
      .is('deleted_at', null)
      .gte('date', new Date(new Date().getFullYear(), 0, 1).toISOString());

    // Aggregate by source
    const bySource = { karma: 0, vishwakarma: 0, other: 0 };

    if (txns) {
      txns.forEach(t => {
        const meta = JSON.parse(t.metadata || '{}');
        const source = meta.source || 'other';
        if (source === 'karma' || source === 'vishwakarma') {
          bySource[source] += Number(t.amount);
        } else {
          bySource.other += Number(t.amount);
        }
      });
    }

    return c.json({
      period: new Date().getFullYear(),
      sources: bySource,
      total_transactions: txns?.length || 0,
      generated_at: new Date().toISOString()
    });
  });

  // ==============================================================
  // SYNC ENDPOINTS - Receive data from Karma/Vishwakarma
  // ==============================================================

  // Helper: Get valid sync keys (current + previous for rotation)
  async function getSyncKeys(env) {
    const KEYS_NAMESPACE = 'AUTH_KEYS';  // Reuse existing KV
    const GRACE_PERIOD_DAYS = 7;

    // Get from KV or initialize
    const stored = await env[KEYS_NAMESPACE]?.get('sync_keys', 'json');
    if (stored) {
      const keyAge = Date.now() - stored.created;

      // Auto-rotate if current key is older than 30 days
      if (keyAge > 30 * 24 * 60 * 60 * 1000) {
        return await rotateSyncKeys(env);
      }
      return stored;
    }

    // Initialize first key pair
    return await rotateSyncKeys(env);
  }

  async function rotateSyncKeys(env) {
    const KEYS_NAMESPACE = 'AUTH_KEYS';

    const newKey = await crypto.subtle.generateKey(
      { name: 'HMAC', hash: 'SHA-256' },
      true,
      ['sign', 'verify']
    );

    const exported = await crypto.subtle.exportKey('raw', newKey);
    const keyBase64 = btoa(String.fromCharCode(...new Uint8Array(exported)));

    const current = keyBase64;
    const previous = (await env[KEYS_NAMESPACE]?.get('sync_keys', 'json'))?.current;

    const keyData = {
      current,
      previous,
      previousCreated: previous ? Date.now() : null,
      created: Date.now()
    };

    await env[KEYS_NAMESPACE]?.put('sync_keys', JSON.stringify(keyData));

    return { current, previous };
  }

  // Get current sync key (for Karma to fetch on startup)
  app.get('/api/v1/sync/key', async (c) => {
    const keys = await getSyncKeys(c.env);
    return c.json({
      current_key: keys.current,
      key_created: keys.created,
      previous_key_active: !!keys.previous
    });
  });

  // Key rotation endpoint (for admin to manually rotate)
  app.post('/api/v1/sync/rotate', async (c) => {
    const apiKey = c.req.header('Authorization')?.replace('Bearer ', '');
    const validKeys = await getSyncKeys(c.env);

    if (!apiKey || (apiKey !== validKeys.current && apiKey !== validKeys.previous)) {
      return errorResponse(c, 'UNAUTHORIZED');
    }

    const newKeys = await rotateSyncKeys(c.env);

    return c.json({
      success: true,
      rotated: true,
      current_key: newKeys.current,
      previous_key_valid_for: '7 days'
    });
  });

  // Sync endpoint for Karma (accepts current or previous key for rotation)
  app.post('/api/v1/karma/sync', async (c) => {
    const apiKey = c.req.header('Authorization')?.replace('Bearer ', '');

    // Verify API key (accepts current OR previous key)
    const validKeys = await getSyncKeys(c.env);
    if (!apiKey || !validKeys || !validKeys.current || !validKeys.previous) {
      return errorResponse(c, 'UNAUTHORIZED', { details: { reason: 'no_keys' } });
    }
    if (apiKey !== validKeys.current && apiKey !== validKeys.previous) {
      return errorResponse(c, 'UNAUTHORIZED', { details: { reason: 'invalid_key' } });
    }

    const {
      month, source, task_count, total_earnings,
      total_commission, net_earnings, gst_collected
    } = await c.req.json();

    const db = getSupabase(c.env);

    // Store the summary in transactions
    const { data, error } = await db.from('transactions').insert({
      organization_id: c.env.MAIN_ORG_ID || 'default',
      type: 'income',
      category: 'compute',
      description: `Karma Monthly Summary - ${month}`,
      amount: total_commission,  // This is the platform revenue
      date: new Date().toISOString(),
      metadata: JSON.stringify({
        source: 'karma_sync',
        month,
        task_count,
        total_earnings,
        net_earnings,
        gst_collected,
        synced_at: new Date().toISOString()
      })
    }).select().single();

    if (error) {
      return errorResponse(c, 'INVALID_INPUT', { message: error.message });
    }

    return c.json({
      success: true,
      synced: {
        month,
        source: 'karma',
        task_count,
        total_earnings,
        gst_collected
      }
    });
  });

  // Sync endpoint for Vishwakarma (accepts current or previous key)
  app.post('/api/v1/vishwakarma/sync', async (c) => {
    const apiKey = c.req.header('Authorization')?.replace('Bearer ', '');

    const validKeys = await getSyncKeys(c.env);
    if (!apiKey || !validKeys || (apiKey !== validKeys.current && apiKey !== validKeys.previous)) {
      return errorResponse(c, 'UNAUTHORIZED');
    }

    const {
      month, source, total_cost, depreciation,
      assets_added
    } = await c.req.json();

    const db = getSupabase(c.env);

    const { data, error } = await db.from('transactions').insert({
      organization_id: c.env.MAIN_ORG_ID || 'default',
      type: 'expense',
      category: 'infrastructure',
      description: `Vishwakarma Monthly Summary - ${month}`,
      amount: total_cost,
      date: new Date().toISOString(),
      metadata: JSON.stringify({
        source: 'vishwakarma_sync',
        month,
        depreciation,
        assets_added,
        synced_at: new Date().toISOString()
      })
    }).select().single();

    if (error) {
      return errorResponse(c, 'INVALID_INPUT', { message: error.message });
    }

    return c.json({
      success: true,
      synced: {
        month,
        source: 'vishwakarma',
        total_cost,
        depreciation
      }
    });
  });
}
