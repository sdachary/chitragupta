// Partnership commission tracking (KAN-116).
//
// A partner earns commission on a base amount (a sale, a referral conversion,
// a manual adjustment) under a rule that says how much of it they get. This
// module is the foundation for referrals (KAN-117), payouts (KAN-121) and
// settlement reports (KAN-122), so the rules live here once.
//
// Money is integer paise everywhere, like lib/gst.ts: the commission a partner
// earns has to re-add to the payout exactly, and a float rupee loses a paisa on
// the way through.

import type { SupabaseClient } from '@supabase/supabase-js'
import { toPaise } from './gst'

/** Any Supabase client — the worker's service-role client or the browser one. */
export type DbClient = SupabaseClient

export type CommissionType = 'percentage' | 'fixed'
export type CommissionBasis = 'sale_value' | 'gold_value' | 'net_profit'
export type CommissionStatus = 'pending' | 'approved' | 'paid' | 'void'
export type CommissionSource = 'sale' | 'referral' | 'adjustment'

export interface CommissionRule {
  id?: string
  workspace_id?: string
  /** null = the workspace default rule. */
  partner_id?: string | null
  name: string
  commission_type: CommissionType
  /** Percent of the base, e.g. 2.5 for 2.5%. */
  rate: number
  /** Rupees. Used when commission_type is 'fixed'. */
  fixed_amount: number
  basis: CommissionBasis
  /** Commission floor in rupees. null = no floor. */
  min_amount?: number | null
  /** Commission cap in rupees. null = no cap. */
  max_amount?: number | null
  effective_from?: string | null
  effective_to?: string | null
  is_active?: boolean
}

export interface CommissionEntry {
  id: string
  workspace_id: string
  partner_id: string | null
  rule_id: string | null
  source_type: CommissionSource
  source_id: string | null
  base_amount: number
  base_amount_paise: number
  rate: number | null
  amount: number
  amount_paise: number
  status: CommissionStatus
  period_start: string | null
  period_end: string | null
  payout_id: string | null
  notes: string | null
  created_at: string
  updated_at: string
  approved_at: string | null
  paid_at: string | null
}

export interface CommissionSummary {
  count: number
  pendingPaise: number
  approvedPaise: number
  paidPaise: number
  voidPaise: number
  totalPaise: number
}

/** Paise to rupees. Two decimals, no float drift beyond them. */
export function fromPaise(paise: number): number {
  return Math.round(paise) / 100
}

/**
 * The commission a rule earns on a base amount, in paise.
 *
 * A percentage rule rounds half-up at paise. A fixed rule ignores the base.
 * min_amount / max_amount clamp the *commission* (a floor and a cap), not the
 * base — a merchant who caps commission at 5000 means 5000 of commission.
 */
export function computeCommissionPaise(rule: CommissionRule, baseAmountPaise: number): number {
  const base = Math.round(baseAmountPaise)
  if (!Number.isFinite(base) || base <= 0) return 0

  let amount: number
  if (rule.commission_type === 'fixed') {
    amount = toPaise(rule.fixed_amount)
  } else {
    const rate = Number(rule.rate) || 0
    amount = Math.round((base * rate) / 100)
  }

  if (rule.min_amount != null) amount = Math.max(amount, toPaise(rule.min_amount))
  if (rule.max_amount != null) amount = Math.min(amount, toPaise(rule.max_amount))
  return Math.max(0, amount)
}

/** Commission plus the rupees figure, for callers that need both. */
export function computeCommission(rule: CommissionRule, baseAmountPaise: number) {
  const amountPaise = computeCommissionPaise(rule, baseAmountPaise)
  return { amountPaise, amount: fromPaise(amountPaise), basePaise: Math.round(baseAmountPaise) }
}

/**
 * Is a rule in force on a date? ISO yyyy-mm-dd compares correctly as strings.
 */
export function isRuleEffective(rule: CommissionRule, onDate: string): boolean {
  if (rule.is_active === false) return false
  if (rule.effective_from && onDate < rule.effective_from) return false
  if (rule.effective_to && onDate > rule.effective_to) return false
  return true
}

/**
 * The rule that applies to a partner on a date.
 *
 * A partner-specific rule beats the workspace default. Among rules of the same
 * specificity the most recently effective one wins, so a rate change does not
 * need the old row deleted.
 */
export function selectCommissionRule(
  rules: CommissionRule[],
  { partnerId, onDate }: { partnerId?: string | null; onDate: string },
): CommissionRule | null {
  const effective = rules.filter(r => isRuleEffective(r, onDate))
  if (effective.length === 0) return null

  const specific = partnerId ? effective.filter(r => r.partner_id === partnerId) : []
  const pool = specific.length > 0 ? specific : effective.filter(r => !r.partner_id)
  if (pool.length === 0) return null

  return [...pool].sort((a, b) => (b.effective_from ?? '').localeCompare(a.effective_from ?? ''))[0]
}

/** Totals per status. Pure, so the numbers can be tested without a database. */
export function summarizeCommissions(entries: CommissionEntry[]): CommissionSummary {
  const summary: CommissionSummary = {
    count: entries.length,
    pendingPaise: 0,
    approvedPaise: 0,
    paidPaise: 0,
    voidPaise: 0,
    totalPaise: 0,
  }
  for (const entry of entries) {
    const amount = Number(entry.amount_paise ?? toPaise(entry.amount))
    if (!Number.isFinite(amount)) continue
    summary.totalPaise += amount
    if (entry.status === 'pending') summary.pendingPaise += amount
    else if (entry.status === 'approved') summary.approvedPaise += amount
    else if (entry.status === 'paid') summary.paidPaise += amount
    else if (entry.status === 'void') summary.voidPaise += amount
  }
  return summary
}

// ---------------------------------------------------------------------------
// Database access
// ---------------------------------------------------------------------------

export async function listCommissionRules(
  db: DbClient,
  { workspaceId, partnerId }: { workspaceId: string; partnerId?: string | null },
): Promise<CommissionRule[]> {
  let query = db.from('commission_rules').select('*').eq('workspace_id', workspaceId)
  if (partnerId !== undefined) {
    query = partnerId === null ? query.is('partner_id', null) : query.eq('partner_id', partnerId)
  }
  const { data, error } = await query.order('created_at', { ascending: true })
  if (error) throw new Error(`[commission] failed to list rules: ${error.message}`)
  return (data ?? []) as CommissionRule[]
}

export async function upsertCommissionRule(
  db: DbClient,
  { workspaceId, rule }: { workspaceId: string; rule: CommissionRule },
): Promise<CommissionRule> {
  const row = {
    workspace_id: workspaceId,
    partner_id: rule.partner_id ?? null,
    name: rule.name,
    commission_type: rule.commission_type,
    rate: rule.rate,
    fixed_amount: rule.fixed_amount,
    basis: rule.basis,
    min_amount: rule.min_amount ?? null,
    max_amount: rule.max_amount ?? null,
    effective_from: rule.effective_from ?? null,
    effective_to: rule.effective_to ?? null,
    is_active: rule.is_active ?? true,
    updated_at: new Date().toISOString(),
  }

  if (rule.id) {
    const { data, error } = await db
      .from('commission_rules')
      .update(row)
      .eq('id', rule.id)
      .eq('workspace_id', workspaceId)
      .select()
      .single()
    if (error) throw new Error(`[commission] failed to update rule: ${error.message}`)
    return data as CommissionRule
  }

  const { data, error } = await db
    .from('commission_rules')
    .insert({ ...row, created_at: new Date().toISOString() })
    .select()
    .single()
  if (error) throw new Error(`[commission] failed to create rule: ${error.message}`)
  return data as CommissionRule
}

/**
 * Write one commission earning to the ledger. It starts at 'pending' — nobody
 * is paid on an unapproved entry.
 */
export async function recordCommission(
  db: DbClient,
  params: {
    workspaceId: string
    partnerId: string
    rule: CommissionRule
    sourceType: CommissionSource
    sourceId?: string | null
    baseAmountPaise: number
    periodStart?: string | null
    periodEnd?: string | null
    notes?: string | null
    createdAt?: string
  },
): Promise<CommissionEntry> {
  const now = new Date().toISOString()
  const basePaise = Math.round(params.baseAmountPaise)
  const amountPaise = computeCommissionPaise(params.rule, basePaise)

  const { data, error } = await db
    .from('commission_entries')
    .insert({
      workspace_id: params.workspaceId,
      partner_id: params.partnerId,
      rule_id: params.rule.id ?? null,
      source_type: params.sourceType,
      source_id: params.sourceId ?? null,
      base_amount: fromPaise(basePaise),
      base_amount_paise: basePaise,
      rate: params.rule.commission_type === 'percentage' ? params.rule.rate : null,
      amount: fromPaise(amountPaise),
      amount_paise: amountPaise,
      status: 'pending',
      period_start: params.periodStart ?? null,
      period_end: params.periodEnd ?? null,
      notes: params.notes ?? null,
      created_at: params.createdAt ?? now,
      updated_at: now,
    })
    .select()
    .single()
  if (error) throw new Error(`[commission] failed to record commission: ${error.message}`)
  return data as CommissionEntry
}

export async function listCommissionEntries(
  db: DbClient,
  params: {
    workspaceId: string
    partnerId?: string | null
    status?: CommissionStatus
    sourceType?: CommissionSource
    from?: string | null
    to?: string | null
    limit?: number
  },
): Promise<CommissionEntry[]> {
  let query = db.from('commission_entries').select('*').eq('workspace_id', params.workspaceId)
  if (params.partnerId) query = query.eq('partner_id', params.partnerId)
  if (params.status) query = query.eq('status', params.status)
  if (params.sourceType) query = query.eq('source_type', params.sourceType)
  if (params.from) query = query.gte('created_at', params.from)
  if (params.to) query = query.lte('created_at', `${params.to}T23:59:59.999Z`)

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(params.limit ?? 500)
  if (error) throw new Error(`[commission] failed to list entries: ${error.message}`)
  return (data ?? []) as CommissionEntry[]
}

/** Approve entries so they become payable. Returns how many rows moved. */
export async function approveCommissionEntries(
  db: DbClient,
  { workspaceId, entryIds }: { workspaceId: string; entryIds: string[] },
): Promise<number> {
  if (entryIds.length === 0) return 0
  const now = new Date().toISOString()
  const { data, error } = await db
    .from('commission_entries')
    .update({ status: 'approved', approved_at: now, updated_at: now })
    .eq('workspace_id', workspaceId)
    .in('id', entryIds)
    .eq('status', 'pending')
    .select('id')
  if (error) throw new Error(`[commission] failed to approve entries: ${error.message}`)
  return data?.length ?? 0
}

export async function getCommissionSummary(
  db: DbClient,
  params: {
    workspaceId: string
    partnerId?: string | null
    from?: string | null
    to?: string | null
  },
): Promise<CommissionSummary> {
  const entries = await listCommissionEntries(db, params)
  return summarizeCommissions(entries)
}
