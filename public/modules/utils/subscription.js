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
  } catch { /* DB unreachable — use fallback plan */ }

  // Mirrors chitragupta.plan_limits. Only reached when that read fails.
  const FALLBACK = {
    FREE: { max_transactions: 100, max_members: 5, max_organizations: 1 },
    PAID: { max_transactions: -1, max_members: -1, max_organizations: -1 },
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

/**
 * Returns null when the org may create new records, otherwise a human-readable
 * reason. Reads and exports are not routed through here, which is what makes
 * "your account goes read-only" true rather than "your account disappears".
 */
async function subscriptionBlockReason(env, orgId) {
  try {
    const db = getSupabaseAdmin(env) || getSupabase(env)
    const { data } = await db
      .from('businesses')
      .select('subscription_status, subscription_period_end, subscription_tier, trial_end')
      .eq('id', orgId)
      .single()
    if (!data) return null

    if (data.subscription_status === 'canceled') {
      return 'Subscription is canceled. Please renew to continue.'
    }
    if (data.subscription_status === 'past_due' &&
        data.subscription_period_end &&
        new Date(data.subscription_period_end) < new Date()) {
      return 'Subscription is past_due. Please renew to continue.'
    }

    // Owner decision 2026-10-04: the trial is 14 days or 100 transactions,
    // whichever ends first. The 100 is enforced by checkOrgLimit below; this is
    // the 14 days. Before this existed nothing expired a trial at all — a FREE
    // organization stayed FREE forever, so the trial on the landing page never
    // ended. Only FREE is gated: an admin applying a paid tier clears trial_end,
    // and a paid org must never be expired by a stale trial date.
    const tier = data.subscription_tier || 'FREE'
    if (tier === 'FREE' && data.trial_end && new Date(data.trial_end) < new Date()) {
      return 'Your 14-day trial has ended. Everything you have recorded stays readable and exportable — subscribe to keep recording new transactions.'
    }

    return null
  } catch (err) {
    // Fail open. A database hiccup must not lock a paying merchant out of their
    // own ledger; the transaction cap below still applies either way.
    console.error('[subscription] subscriptionBlockReason error:', err)
    return null
  }
}

export async function subscriptionLimitCheck(c, resource) {
  const orgId = c.get('organizationId')
  if (!orgId) return

  const blockReason = await subscriptionBlockReason(c.env, orgId)
  if (blockReason) {
    return c.json({
      error: blockReason,
      code: 'SUBSCRIPTION_INACTIVE',
    }, 403)
  }

  const result = await checkOrgLimit(c.env, orgId, resource)
  if (result.allowed) return

  // There is one paid tier now, so this is only ever the trial tier. It used to
  // name STARTER or PRO depending on where the org already was, which told a
  // trialling customer to "upgrade to STARTER" — a plan that no longer exists.
  const upgradeTo = 'PAID'

  return c.json({
    error: `${resource === 'transactions' ? 'Transaction' : 'Member'} limit reached (${result.current}/${result.max}). Subscribe to the paid plan for unlimited.`,
    code: 'SUBSCRIPTION_LIMIT_REACHED',
    current: result.current,
    limit: result.max,
    tier: result.tier,
    upgradeTo,
  }, 403)
}
