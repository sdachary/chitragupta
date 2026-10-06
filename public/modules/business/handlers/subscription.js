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

    // FREE is the trial tier and PAID is the only paid one. Owner decision
    // 2026-10-05: collapse STARTER and PRO. Keeping the list in sync with
    // subscription_pricing.tier's CHECK constraint in the migration.
    if (!['FREE', 'PAID'].includes(targetTier)) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid tier. Choose FREE for the trial or PAID.' });
    }

    const org = c.get('organization');
    const currentTier = org.subscription_tier;
    if (currentTier === targetTier) return errorResponse(c, 'INVALID_INPUT', { message: `Already on ${targetTier} plan.` });

    // Payments are manual (UPI/bank) and there is no checkout to verify
    // against, so the UTR / bank reference IS the verification trail. Without
    // it an owner could self-upgrade without paying and nothing would record
    // the fact. Deepak reconciles these against statements out of band.
    const paymentRef = typeof body.payment_ref === 'string' ? body.payment_ref.trim().slice(0, 100) : '';
    if (targetTier === 'PAID' && !paymentRef) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Payment reference (UTR / bank transaction id) is required to activate the paid plan.' });
    }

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

    // insert() returns supabase-js's filter builder, which is thenable but has
    // no .catch — calling it threw AFTER the tier was already updated, so a
    // paid customer got a 500 for an upgrade that succeeded. Two-arg .then.
    await db.from('subscription_events').insert({
      business_id: orgId, from_tier: currentTier, to_tier: targetTier,
      reason: targetTier === 'PAID' ? `manual_upgrade:${paymentRef}` : (body.reason || 'manual_downgrade'),
      created_by: c.get('user')?.userId,
    }).then(() => {}, () => {});

    return c.json({ message: `Upgraded to ${targetTier}`, tier: targetTier, previousTier: currentTier });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
