import { getSupabaseAdmin, getSupabase } from './supabase.js'

const PLANS_CACHE = new Map()

async function getPlanLimits(env) {
  if (PLANS_CACHE.size > 0) return PLANS_CACHE

  try {
    const db = getSupabaseAdmin(env) || getSupabase(env)
    const { data, error } = await db.from('plan_limits').select('*')
    if (!error && data?.length) {
      for (const plan of data) {
        PLANS_CACHE.set(plan.tier, plan)
      }
      return PLANS_CACHE
    }
  } catch {}

  const FALLBACK = {
    FREE: { max_transactions: 100, max_members: 5, max_organizations: 1 },
    STARTER: { max_transactions: 1000, max_members: 10, max_organizations: 3 },
    PRO: { max_transactions: -1, max_members: -1, max_organizations: -1 },
  }
  for (const [k, v] of Object.entries(FALLBACK)) PLANS_CACHE.set(k, v)
  return PLANS_CACHE
}

export async function checkOrgLimit(env, orgId, resource) {
  const plans = await getPlanLimits(env)
  const db = getSupabaseAdmin(env) || getSupabase(env)

  const { data: biz, error: bizErr } = await db
    .from('businesses')
    .select('subscription_tier')
    .eq('id', orgId)
    .single()

  if (bizErr || !biz) return { allowed: true }

  const tier = biz.subscription_tier || 'FREE'
  const limits = plans.get(tier) || plans.get('FREE')
  const max = resource === 'transactions' ? limits?.max_transactions
    : resource === 'members' ? limits?.max_members
    : -1

  if (max === -1) return { allowed: true, tier, max: -1 }

  const table = resource === 'transactions' ? 'transactions' : 'business_members'
  const column = resource === 'transactions' ? 'business_id' : 'business_id'

  let query = db
    .from(table)
    .select('count', { count: 'exact', head: true })
    .eq(column, orgId)
    .is('deleted_at', null)

  if (resource === 'transactions') {
    const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString()
    query = query.gte('created_at', startOfMonth)
  }

  const { count, error: countErr } = await query

  if (countErr) return { allowed: true }

  const current = count || 0
  return {
    allowed: current < max,
    tier,
    current,
    max,
    remaining: max - current,
  }
}

async function checkSubscriptionStatus(env, orgId) {
  try {
    const db = getSupabaseAdmin(env) || getSupabase(env)
    const { data } = await db
      .from('businesses')
      .select('subscription_status, subscription_period_end')
      .eq('id', orgId)
      .single()
    if (!data) return true

    if (data.subscription_status === 'canceled') return false
    if (data.subscription_status === 'past_due' &&
        data.subscription_period_end &&
        new Date(data.subscription_period_end) < new Date()) return false

    return true
  } catch (err) {
    console.error('[subscription] checkSubscriptionStatus error:', err)
    return true
  }
}

export async function subscriptionLimitCheck(c, resource) {
  const orgId = c.get('organizationId')
  if (!orgId) return

  const statusOk = await checkSubscriptionStatus(c.env, orgId)
  if (!statusOk) {
    return c.json({
      error: 'Subscription is past_due or canceled. Please renew to continue.',
      code: 'SUBSCRIPTION_INACTIVE',
    }, 403)
  }

  const result = await checkOrgLimit(c.env, orgId, resource)
  if (result.allowed) return

  const tierLabel = result.tier.charAt(0) + result.tier.slice(1).toLowerCase()
  const upgradeTo = result.tier === 'FREE' ? 'STARTER' : 'PRO'

  return c.json({
    error: `${resource === 'transactions' ? 'Transaction' : 'Member'} limit reached (${result.current}/${result.max}). Upgrade to ${upgradeTo} for more.`,
    code: 'SUBSCRIPTION_LIMIT_REACHED',
    current: result.current,
    limit: result.max,
    tier: result.tier,
    upgradeTo,
  }, 403)
}
