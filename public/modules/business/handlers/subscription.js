import { getSupabaseAdmin, getSupabase } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';
import { checkOrgLimit } from '../../utils/subscription.js';

export async function getSubscriptionHandler(c) {
  const orgId = c.get('organizationId');
  const result = await checkOrgLimit(c.env, orgId, 'transactions');
  const memberResult = await checkOrgLimit(c.env, orgId, 'members');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const { data: pricing } = await db.from('subscription_pricing').select('*').order('tier').order('billing_cycle');

  // The plan cards. Prices come from the subscription_pricing rows (the UI
  // matches them by tier + billing cycle), but the card copy — names, limits,
  // features — is this array. So it must match
  // 20261004002_single_paid_tier.sql, or the price a customer pays stops
  // matching the card they clicked. They said ₹499/₹4,999 and ₹1,499/₹14,999
  // for tiers that no longer exist.
  const plans = pricing ? [
    { tier: 'FREE', name: 'Trial', maxTransactions: 100, maxMembers: 5, features: ['Reports', 'CSV Import', 'GST Compliance', 'API Access'], monthly: 0, annual: 0 },
    { tier: 'PAID', name: 'Paid', maxTransactions: -1, maxMembers: -1, features: ['Unlimited transactions', 'Unlimited members', 'TDS Compliance', 'CSV Import', 'Reports', 'API Access', 'Priority Support'], monthly: 999, annual: 9990 },
  ] : [];

  return c.json({
    tier: result.tier,
    usage: { transactions: result.current, members: memberResult.current },
    limits: { transactions: result.max, members: memberResult.max },
    plans, pricing: pricing || [],
  });
}

export async function upgradeSubscriptionHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    const targetTier = body.tier?.toUpperCase();
    const cycle = (body.billing_cycle || 'monthly').toLowerCase();

    // FREE is the trial tier and PAID is the only paid one. Owner decision
    // 2026-10-05: collapse STARTER and PRO. Keeping the list in sync with
    // subscription_pricing.tier's CHECK constraint in the migration.
    if (!['FREE', 'PAID'].includes(targetTier)) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid tier. Choose FREE for the trial or PAID.' });
    }
    if (!['monthly', 'annual'].includes(cycle)) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid billing cycle. Choose monthly or annual.' });
    }

    const org = c.get('organization');
    const currentTier = org.subscription_tier;
    if (currentTier === targetTier) return errorResponse(c, 'INVALID_INPUT', { message: `Already on ${targetTier} plan.` });

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    // Downgrade needs no payment: immediate, with the 14-day renewal for a
    // profile whose trial window is gone (never "never expires").
    if (targetTier === 'FREE') {
      const patch = { subscription_tier: 'FREE' };
      if (!org.trial_end) {
        patch.trial_end = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
      }
      const { error } = await db.from('businesses').update(patch).eq('id', orgId).select().single();
      if (error) throw error;
      await db.from('subscription_events').insert({
        business_id: orgId, from_tier: currentTier, to_tier: 'FREE',
        reason: body.reason || 'manual_downgrade', created_by: c.get('user')?.userId,
      }).then(() => {}, () => {});
      return c.json({ message: 'Downgraded to FREE', tier: 'FREE', previousTier: currentTier });
    }

    // Paid activation is request-then-approve (owner decision 2026-10-06):
    // payments are manual UPI/bank, so the UTR IS the receipt and a
    // super-admin approves after reconciling it against statements. The tier
    // flips on approval, never on submit — self-activation would let anyone
    // take PAID without paying.
    const paymentRef = typeof body.payment_ref === 'string' ? body.payment_ref.trim().slice(0, 100) : '';
    if (!paymentRef) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Payment reference (UTR / bank transaction id) is required.' });
    }

    const { data: existing } = await db.from('payment_requests')
      .select('id').eq('business_id', orgId).eq('status', 'pending').limit(1);
    if (existing?.length) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'A payment request is already pending review. Wait for approval.' });
    }

    // Amount comes from subscription_pricing, never the request: a
    // client-supplied amount is a request to be charged that number.
    const { data: priceRow } = await db.from('subscription_pricing')
      .select('price').eq('tier', 'PAID').eq('billing_cycle', cycle).single();
    const amount = Number(priceRow?.price);
    if (!Number.isFinite(amount) || amount <= 0) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: 'Paid pricing is not configured. Contact support.' });
    }

    const { data: req, error: reqErr } = await db.from('payment_requests').insert({
      business_id: orgId, tier: 'PAID', billing_cycle: cycle,
      amount, utr: paymentRef, status: 'pending',
      created_by: c.get('user')?.userId || null,
    }).select().single();
    if (reqErr) throw reqErr;

    return c.json({ message: 'Payment request submitted. It activates on admin approval.', request_id: req.id, tier: 'PAID', status: 'pending' });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

/** Super-admin gate: users.is_admin (DB flag) OR env allowlist
 * (c.get('user').isAdminByEnv, attached by authMiddleware which runs first). */
async function requireSuperAdmin(c) {
  const user = c.get('user');
  if (user?.isAdminByEnv) {
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    return { db, userId: user.userId };
  }
  const userId = user?.userId;
  if (!userId) return { error: errorResponse(c, 'UNAUTHORIZED', {}) };
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data } = await db.from('users').select('is_admin').eq('id', userId).single();
  if (data?.is_admin !== true) return { error: errorResponse(c, 'FORBIDDEN', { message: 'Admin only.' }) };
  return { db, userId };
}

export async function listPaymentRequestsHandler(c) {
  try {
    const gate = await requireSuperAdmin(c);
    if (gate.error) return gate.error;
    const { data, error } = await gate.db.from('payment_requests')
      .select('*, business:business_id(id, name, subscription_tier)')
      .eq('status', 'pending').order('created_at');
    if (error) throw error;
    return c.json({ requests: data || [] });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function decidePaymentRequestHandler(c) {
  try {
    const gate = await requireSuperAdmin(c);
    if (gate.error) return gate.error;
    const { db, userId } = gate;
    const id = c.req.param('requestId');
    const body = await c.req.json();
    const approve = body.decision === 'approve';

    const { data: req, error: reqErr } = await db.from('payment_requests')
      .select('*').eq('id', id).single();
    if (reqErr || !req) return errorResponse(c, 'NOT_FOUND', { message: 'Request not found.' });
    if (req.status !== 'pending') {
      return errorResponse(c, 'INVALID_INPUT', { message: `Already ${req.status}.` });
    }

    if (!approve) {
      await db.from('payment_requests')
        .update({ status: 'rejected', decided_by: userId, decided_at: new Date().toISOString() })
        .eq('id', id);
      return c.json({ message: 'Request rejected.', status: 'rejected' });
    }

    // Approval flips the tier and clears trial_end so the 14-day gate in
    // utils/subscription.js can never expire a paying account.
    const { error: upErr } = await db.from('businesses')
      .update({ subscription_tier: 'PAID', trial_end: null })
      .eq('id', req.business_id).select().single();
    if (upErr) throw upErr;
    await db.from('payment_requests')
      .update({ status: 'approved', decided_by: userId, decided_at: new Date().toISOString() })
      .eq('id', id);
    await db.from('subscription_events').insert({
      business_id: req.business_id, from_tier: 'FREE', to_tier: 'PAID',
      reason: `manual_upgrade:${req.utr}`, created_by: userId,
    }).then(() => {}, () => {});
    return c.json({ message: 'Approved. PAID is active.', status: 'approved' });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
