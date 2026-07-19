import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../utils/errors.js';
import { logAudit } from '../utils/audit-log.js';
import { authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import { subscriptionLimitCheck } from '../utils/subscription.js';
import { z } from 'zod';

export function registerApprovalRoutes(app) {

  // ════════════════════════════════════════════════════════════════════════
  // SETTLEMENT SCHEDULING
  // ════════════════════════════════════════════════════════════════════════

  const SettlementScheduleSchema = z.object({
    frequency: z.enum(['daily', 'weekly', 'monthly', 'quarterly']),
    day_of_week: z.number().min(0).max(6).optional(),
    day_of_month: z.number().min(1).max(31).optional(),
    run_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Must be HH:MM format'),
    is_active: z.boolean().optional()
  });

  app.post('/api/v1/organizations/:org_id/settlement-schedules', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.req.param('org_id');
      const body = SettlementScheduleSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data, error } = await db.from('settlement_schedules').insert({
        organization_id: orgId, ...body
      }).select().single();
      if (error) throw error;
      return c.json(data, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.get('/api/v1/organizations/:org_id/settlement-schedules', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const orgId = c.req.param('org_id');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data, error } = await db.from('settlement_schedules').select('*').eq('organization_id', orgId).order('created_at', { ascending: false });
      if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
      return c.json(Array.isArray(data) ? data : []);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.put('/api/v1/organizations/:org_id/settlement-schedules/:scheduleId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const scheduleId = c.req.param('scheduleId');
      const body = SettlementScheduleSchema.partial().parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data, error } = await db.from('settlement_schedules').update({ ...body, updated_at: new Date().toISOString() }).eq('id', scheduleId).select().single();
      if (error) throw error;
      return c.json(data);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.delete('/api/v1/organizations/:org_id/settlement-schedules/:scheduleId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    const scheduleId = c.req.param('scheduleId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { error } = await db.from('settlement_schedules').delete().eq('id', scheduleId);
    return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json({ success: true });
  });

  // Execute settlement: creates settlement transactions to balance partners
  app.post('/api/v1/organizations/:org_id/settlements/run', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c, next) => { const limitErr = await subscriptionLimitCheck(c, 'transactions'); if (limitErr) return limitErr; await next(); }, rbacMiddleware('canManageTransactions'), async (c) => {
    const orgId = c.req.param('org_id');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    try {
      const { data: members } = await db.from('business_members').select('*').eq('business_id', orgId);
      const { data: txns } = await db.from('transactions').select('*').eq('business_id', orgId).is('deleted_at', null);
      if (!members || members.length < 2) return errorResponse(c, 'INVALID_INPUT', { message: 'Need at least 2 partners to settle' });

      const allMembers = members || [];
      const activeMembers = allMembers.filter(m => !m.is_silent);
      if (activeMembers.length < 1) return errorResponse(c, 'INVALID_INPUT', { message: 'Need at least 1 active partner to settle' });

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

      const balances = {};
      allMembers.forEach(m => { balances[m.id] = 0; });

      txns?.forEach(t => {
        const amount = Number(t.amount || 0);
        
        if (t.type === 'income') {
          const revenue = Number(t.revenue_amount || amount || 0);
          const cost = Number(t.cost_amount || 0);
          const profit = revenue - cost;

          const expensePartner = t.expense_borne_by ? members.find(m => m.id === t.expense_borne_by) : null;
          const revenuePartner = t.amount_received_by ? members.find(m => m.id === t.amount_received_by) : null;

          if (expensePartner && revenuePartner) {
            const expSilent = !!expensePartner.is_silent;
            const revSilent = !!revenuePartner.is_silent;

            if (!expSilent && revSilent) {
              const revDist = distributeAmount(revenue, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
              activeMembers.forEach(am => { balances[am.id] += revDist[am.id]; });
              balances[revenuePartner.id] -= revenue;
            } else if (expSilent && revSilent) {
              const profitDist = distributeAmount(profit, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
              activeMembers.forEach(am => { balances[am.id] += profitDist[am.id]; });
              balances[revenuePartner.id] -= profit;
            } else if (!expSilent && !revSilent) {
              // Both active — no external settlement needed
            } else if (expSilent && !revSilent) {
              const costDist = distributeAmount(cost, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
              activeMembers.forEach(am => { balances[am.id] -= costDist[am.id]; });
              balances[expensePartner.id] += cost;
            }
          } else if (expensePartner && !revenuePartner) {
            const expenseVal = cost > 0 ? cost : amount;
            const ownDist = distributeAmount(expenseVal, members, m => Number(m.ownership_percentage || 0));
            members.forEach(m => {
              if (m.id === expensePartner.id) {
                balances[m.id] += expenseVal - ownDist[m.id];
              } else {
                balances[m.id] -= ownDist[m.id];
              }
            });
          } else if (!expensePartner && revenuePartner) {
            if (revenuePartner.is_silent) {
              const revDist = distributeAmount(revenue, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
              activeMembers.forEach(am => { balances[am.id] += revDist[am.id]; });
              balances[revenuePartner.id] -= revenue;
            } else {
              const revDist = distributeAmount(revenue, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
              activeMembers.forEach(am => { balances[am.id] += revDist[am.id]; });
            }
          }
        } else if (t.type === 'expense') {
          const payerId = t.expense_borne_by || t.partner_id;
          const payer = payerId ? members.find(m => m.id === payerId) : null;

          if (payer) {
            const ownDist = distributeAmount(amount, members, m => Number(m.ownership_percentage || 0));
            members.forEach(m => {
              if (m.id === payer.id) {
                balances[m.id] += amount - ownDist[m.id];
              } else {
                balances[m.id] -= ownDist[m.id];
              }
            });
          }
        } else if (t.type === 'investment' && t.partner_id) {
          if (balances[t.partner_id] !== undefined) balances[t.partner_id] += amount;
        } else if (t.type === 'withdrawal' && t.partner_id) {
          if (balances[t.partner_id] !== undefined) balances[t.partner_id] -= amount;
        } else if (t.type === 'settlement') {
          if (t.partner_id && balances[t.partner_id] !== undefined) balances[t.partner_id] += amount;
          if (t.amount_received_by && balances[t.amount_received_by] !== undefined) balances[t.amount_received_by] -= amount;
        }
      });

      // Find who owes whom
      const entries = [];
      const sorted = members.sort((a, b) => balances[a.id] - balances[b.id]);
      let i = 0, j = sorted.length - 1;
      while (i < j) {
        const debtor = sorted[i];
        const creditor = sorted[j];
        const debt = -balances[debtor.id];
        const credit = balances[creditor.id];
        if (debt <= 0.01) { i++; continue; }
        if (credit <= 0.01) { j--; continue; }
        const amount = Math.min(debt, credit);
        if (amount > 0.01) entries.push({
          from_id: debtor.id, // Primary key of business_members
          to_id: creditor.id, // Primary key of business_members
          from_name: debtor.member_name,
          to_name: creditor.member_name,
          amount
        });
        balances[debtor.id] += amount;
        balances[creditor.id] -= amount;
        if (Math.abs(balances[debtor.id]) < 0.01) i++;
        if (Math.abs(balances[creditor.id]) < 0.01) j--;
      }

      // Create settlement transactions
      const settlements = entries.map(e => ({
        business_id: orgId,
        organization_id: orgId,
        type: 'settlement',
        amount: Number(e.amount.toFixed(2)), // Amount in Rupees
        amount_paise: Math.round(e.amount * 100), // Amount in Paise
        description: `Settlement: ${e.from_name} → ${e.to_name}`,
        partner_id: e.from_id, // Paying partner (debtor) member ID
        amount_received_by: e.to_id, // Receiving partner (creditor) member ID
        created_at: new Date().toISOString()
      }));

      if (settlements.length === 0) return c.json({ message: 'Books are already balanced', entries: [] });

      const { data: inserted, error } = await db.from('transactions').insert(settlements).select();
      if (error) throw error;

      // Update schedule last_run_at if triggered by schedule
      const scheduleId = c.req.query('schedule_id');
      if (scheduleId) {
        await db.from('settlement_schedules').update({ last_run_at: new Date().toISOString() }).eq('id', scheduleId);
      }

      // Notify partners via email
      try {
        const { sendEmail } = await import('../utils/email.js');
        const org = await db.from('organizations').select('name').eq('id', orgId).single();
        const entrySummary = entries.map(e => `${e.from_name} → ${e.to_name}: ₹${e.amount.toFixed(2)}`).join('<br>');
        const { data: orgUsers } = await db.from('users').select('email').in('organization_id', [orgId]);
        if (orgUsers) {
          const emails = [...new Set(orgUsers.map(u => u.email).filter(Boolean))];
          for (const email of emails) {
            sendEmail(c.env, {
              to: email,
              subject: `Settlement executed for ${org.data?.name || 'your business'}`,
              html: `<p>Settlement has been executed for <strong>${org.data?.name || 'your business'}</strong>.</p><p><strong>Settlement Entries:</strong></p>${entrySummary}<p>Check your dashboard for details.</p>`
            });
          }
        }
      } catch (_) {}

      return c.json({ message: 'Settlement executed', entries: entries.length, transactions: inserted }, 201);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ════════════════════════════════════════════════════════════════════════
  // APPROVAL WORKFLOWS
  // ════════════════════════════════════════════════════════════════════════

  const ApprovalRequestSchema = z.object({
    entity_type: z.enum(['transaction', 'budget', 'service', 'partner_invite', 'settlement']),
    entity_id: z.string().uuid().optional(),
    action_type: z.enum(['create', 'update', 'delete']),
    payload: z.any().optional(),
    reason: z.string().optional()
  });

  app.post('/api/v1/organizations/:org_id/approval-requests', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const orgId = c.req.param('org_id');
      const body = ApprovalRequestSchema.parse(await c.req.json());
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data, error } = await db.from('approval_requests').insert({
        organization_id: orgId,
        requested_by: user.userId,
        ...body
      }).select().single();
      if (error) throw error;
      return c.json(data, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.get('/api/v1/organizations/:org_id/approval-requests', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.req.param('org_id');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const status = c.req.query('status') || 'pending';
    let query = db.from('approval_requests')
      .select('*, requester:requested_by(id, email, name), reviewer:reviewed_by(id, email, name)')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false });
    if (status !== 'all') query = query.eq('status', status);
    const { data, error } = await query;
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json(data || []);
  });

  app.put('/api/v1/organizations/:org_id/approval-requests/:requestId/approve', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const requestId = c.req.param('requestId');
      const orgId = c.req.param('org_id');
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { review_note } = await c.req.json();

      const { data: request } = await db.from('approval_requests').select('*').eq('id', requestId).single();
      if (!request) return errorResponse(c, 'NOT_FOUND', { message: 'Request not found' });
      if (request.status !== 'pending') return errorResponse(c, 'INVALID_INPUT', { message: 'Request already ' + request.status });

      // Execute the approved action
      if (request.entity_type === 'transaction' && request.action_type === 'create' && request.payload) {
        const { data: txn } = await db.from('transactions').insert({
          business_id: orgId,
          organization_id: orgId,
          ...request.payload
        }).select().single();
        if (!txn) throw new Error('Failed to create transaction');
      }

      const { data, error } = await db.from('approval_requests').update({
        status: 'approved',
        reviewed_by: user.userId,
        review_note: review_note || null,
        reviewed_at: new Date().toISOString()
      }).eq('id', requestId).select().single();
      if (error) throw error;
      return c.json(data);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.put('/api/v1/organizations/:org_id/approval-requests/:requestId/reject', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const requestId = c.req.param('requestId');
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { review_note } = await c.req.json();
      const { data, error } = await db.from('approval_requests').update({
        status: 'rejected',
        reviewed_by: user.userId,
        review_note: review_note || null,
        reviewed_at: new Date().toISOString()
      }).eq('id', requestId).select().single();
      if (error) throw error;
      return c.json(data);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ════════════════════════════════════════════════════════════════════════
  // WEBHOOK RETRIES
  // ════════════════════════════════════════════════════════════════════════

  app.get('/api/v1/organizations/:org_id/webhook-retries', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.req.param('org_id');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const status = c.req.query('status') || 'all';
    const limit = parseInt(c.req.query('limit')) || 50;
    const offset = parseInt(c.req.query('offset')) || 0;
    let query = db.from('webhook_retries').select('*', { count: 'exact' }).eq('organization_id', orgId).order('created_at', { ascending: false }).range(offset, offset + limit - 1);
    if (status !== 'all') query = query.eq('status', status);
    const { data, error, count } = await query;
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ retries: data || [], total: count, limit, offset });
  });

  app.post('/api/v1/organizations/:org_id/webhook-retries/:retryId/retry', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const retryId = c.req.param('retryId');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data: retry } = await db.from('webhook_retries').select('*').eq('id', retryId).single();
      if (!retry) return errorResponse(c, 'NOT_FOUND', { message: 'Retry record not found' });
      if (retry.status === 'delivered') return errorResponse(c, 'INVALID_INPUT', { message: 'Already delivered' });
      if (retry.attempt_count >= retry.max_attempts) return errorResponse(c, 'INVALID_INPUT', { message: 'Max attempts reached' });

      // Attempt delivery
      await db.from('webhook_retries').update({ status: 'delivering', attempt_count: retry.attempt_count + 1, last_attempt_at: new Date().toISOString() }).eq('id', retryId);

      let response;
      try {
        response = await fetch(retry.target_url, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(retry.payload)
        });
      } catch (fetchErr) {
        const nextRetry = new Date(Date.now() + Math.pow(2, retry.attempt_count) * 60000).toISOString();
        await db.from('webhook_retries').update({ status: 'failed', last_error: fetchErr.message, next_retry_at: nextRetry }).eq('id', retryId);
        return errorResponse(c, 'INTERNAL_ERROR', { message: fetchErr.message, status: 502 });
      }

      if (response.ok) {
        await db.from('webhook_retries').update({ status: 'delivered' }).eq('id', retryId);
        return c.json({ message: 'Webhook delivered successfully' });
      } else {
        const nextRetry = new Date(Date.now() + Math.pow(2, retry.attempt_count) * 60000).toISOString();
        await db.from('webhook_retries').update({ status: 'failed', last_error: `HTTP ${response.status}`, next_retry_at: nextRetry }).eq('id', retryId);
        return errorResponse(c, 'INTERNAL_ERROR', { message: `HTTP ${response.status}`, status: 502 });
      }
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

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
    return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json(data, 201);
  });

  app.delete('/api/businesses/:businessId/services/:serviceId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), async (c) => {
    const serviceId = c.req.param('serviceId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { error } = await db.from('services').update({ is_active: false }).eq('id', serviceId);
    c.header('Deprecation', 'true');
    return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json({ success: true });
  });
}
