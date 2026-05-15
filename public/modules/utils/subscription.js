import { getSupabaseAdmin, getSupabase } from './supabase.js';

export const SUBSCRIPTION_TIERS = {
  FREE: { maxTransactions: 100, maxMembers: 5, name: 'Free' },
  STARTER: { maxTransactions: 1000, maxMembers: 10, name: 'Starter' },
  PRO: { maxTransactions: Infinity, maxMembers: Infinity, name: 'Pro' }
};

export const subscriptionCheckMiddleware = (resource, limit) => {
  return async (c, next) => {
    const organization = c.get('organization');
    const tier = organization.subscription_tier || 'FREE';
    const limits = SUBSCRIPTION_TIERS[tier] || SUBSCRIPTION_TIERS.FREE;
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    let currentCount = 0;

    if (resource === 'transactions') {
      const { count } = await db
        .from('transactions')
        .select('count', { count: 'exact', head: true })
        .eq('business_id', c.get('organizationId'))
        .isnull('deleted_at', true);
      currentCount = count || 0;
    } else if (resource === 'members') {
      const { count } = await db
        .from('business_members')
        .select('count', { count: 'exact', head: true })
        .eq('business_id', c.get('organizationId'));
      currentCount = count || 0;
    }

    if (currentCount >= limits[limit]) {
      return c.json({
        error: `Subscription limit reached. Upgrade to ${tier === 'FREE' ? 'Starter' : 'Pro'} for more.`,
        code: 'SUBSCRIPTION_LIMIT_REACHED',
        current: currentCount,
        limit: limits[limit],
        tier: tier,
        upgradeTo: tier === 'FREE' ? 'STARTER' : 'PRO'
      }, 403);
    }

    await next();
  };
};
