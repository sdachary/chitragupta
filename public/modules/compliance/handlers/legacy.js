import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';
import { TransactionSchema, BaseTransactionSchema, ServiceSchema, InvitePartnerSchema } from "../../utils/schemas.js";
import { updateDynamicOwnership } from '../../utils/ownership.js';
import { checkBudgetsAfterTransaction } from '../../utils/budgets.js';

export async function getDeprecatedOrgHandler(c) {
  const organization = c.get('organization');
  c.header('Deprecation', 'true');
  c.header('Link', '</api/v1/organizations/:org_id>; rel="alternate"');
  return c.json({ id: organization.id, name: organization.name, status: organization.status, subscription_tier: organization.subscription_tier });
}

export async function getLegacyTransactionsHandler(c) {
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
}

export async function createLegacyTransactionHandler(c) {
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  let insertedId = null;
  let insertedData = null;
  try {
    const orgId = c.get('organizationId');
    const body = TransactionSchema.parse(await c.req.json());

    if (body.type === 'income' && (body.revenue_amount !== undefined || body.cost_amount !== undefined)) {
      const revenue = Number(body.revenue_amount || 0);
      const cost = Number(body.cost_amount || 0);

      if (revenue === 0 && cost === 0) {
        return c.json({ skipped: true, reason: 'Both revenue and cost are zero. No transaction created.' }, 200);
      }

      const effectiveAmount = revenue || cost || 0;
      const needsRefinement = 
        (revenue === 0 && cost > 0) ||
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
    try { await logAudit(c, 'create', 'transaction', insertedId, null, insertedData); } catch { /* best-effort audit */ }
    return c.json({ ...insertedData, new_budget_alerts: newAlerts }, 201);
  } catch (e) {
    if (insertedId) {
      try { await db.from('transactions').delete().eq('id', insertedId); } catch { /* best-effort audit */ }
    }
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function updateLegacyTransactionHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const txnId = c.req.param('txnId');
    const body = BaseTransactionSchema.partial().parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    
    const { data: existing } = await db.from('transactions').select('*').eq('id', txnId).eq('business_id', orgId).single();
    if (!existing) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });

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
}

export async function deleteLegacyTransactionHandler(c) {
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
}

export async function restoreLegacyTransactionHandler(c) {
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
}

export async function getLegacyMembersHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('business_members').select('*').eq('business_id', orgId);
  c.header('Deprecation', 'true');
  c.header('Link', '</api/v1/organizations/:org_id/members>; rel="alternate"');
  return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json(data);
}

export async function legacyInvitePartnerHandler(c) {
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
    try { await logAudit(c, 'create', 'partner', data.id, null, data); } catch { /* best-effort audit */ }
    c.header('Deprecation', 'true');
    c.header('Link', '</api/v1/auth/invite>; rel="alternate"');
    return c.json(data);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
    throw e;
  }
}

export async function updateMemberOwnershipHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const memberId = c.req.param('memberId');
    const { ownership_percentage } = await c.req.json();
    
    const ownership = Number(ownership_percentage);
    if (isNaN(ownership) || ownership < 0 || ownership > 100) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Ownership percentage must be between 0 and 100' });
    }
    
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
    try { await logAudit(c, 'update', 'member', memberId, { ownership_percentage: currentMemberOwnership }, { ownership_percentage: ownership }); } catch { /* best-effort audit */ }
    return c.json(data);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function calculateLegacySettlementsHandler(c) {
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
}

export async function getLegacyServicesHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('services').select('*').eq('business_id', orgId).eq('is_active', true);
  c.header('Deprecation', 'true');
  c.header('Link', '</api/v1/organizations/:org_id/services>; rel="alternate"');
  return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json(data);
}

export async function createLegacyServiceHandler(c) {
  const orgId = c.get('organizationId');
  const body = await c.req.json();
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('services').insert({ business_id: orgId, ...body }).select().single();
  c.header('Deprecation', 'true');
  c.header('Link', '</api/v1/organizations/:org_id/services>; rel="alternate"');
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  try { await logAudit(c, 'create', 'service', data.id, null, data); } catch { /* best-effort audit */ }
  return c.json(data, 201);
}

export async function updateLegacyServiceHandler(c) {
  const serviceId = c.req.param('serviceId');
  const orgId = c.get('organizationId');
  const body = ServiceSchema.parse(await c.req.json());
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('services').update(body).eq('id', serviceId).eq('business_id', orgId).select().single();
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  try { await logAudit(c, 'update', 'service', serviceId, null, data); } catch { /* best-effort audit */ }
  return c.json(data);
}

export async function deleteLegacyServiceHandler(c) {
  const serviceId = c.req.param('serviceId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { error } = await db.from('services').update({ is_active: false }).eq('id', serviceId);
  c.header('Deprecation', 'true');
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  try { await logAudit(c, 'delete', 'service', serviceId, null, null); } catch { /* best-effort audit */ }
  return c.json({ success: true });
}
