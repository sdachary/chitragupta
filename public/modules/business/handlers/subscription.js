import { getSupabaseAdmin, getSupabase } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';
import { checkOrgLimit } from '../../utils/subscription.js';

export async function getSubscriptionHandler(c) {
  const orgId = c.get('organizationId');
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
}

export async function upgradeSubscriptionHandler(c) {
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
    // Applying a paid tier clears trial_end so the 14-day trial gate in
    // utils/subscription.js can never expire a paying account. Without this,
    // upgrading and later downgrading back to FREE would land on an already
    // expired trial date and lock the org out of writing immediately.
    const patch = { subscription_tier: targetTier };
    if (targetTier !== 'FREE') {
      patch.trial_end = null;
    } else if (!org.trial_end) {
      // Downgrading to FREE with no trial window means "never expires", which is
      // the exact bug this gate exists to close. Give a real 14 days.
      patch.trial_end = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    }

    const { error } = await db.from('businesses').update(patch).eq('id', orgId).select().single();
    if (error) throw error;

    await db.from('subscription_events').insert({
      business_id: orgId, from_tier: currentTier, to_tier: targetTier,
      reason: body.reason || 'manual_upgrade', created_by: c.get('user')?.userId,
    }).catch(() => {});

    return c.json({ message: `Upgraded to ${targetTier}`, tier: targetTier, previousTier: currentTier });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
