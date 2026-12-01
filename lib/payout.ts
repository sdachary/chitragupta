// Payout / commission disbursement (KAN-121).
//
// A payout is one partner, one period: the approved commissions are collected,
// TDS under section 194H (commission and brokerage) is deducted, and the rest
// is what leaves the bank.
//
// The payout reserves its commission entries when it is created, so the same
// commission can never be paid twice; the entries turn 'paid' only when the
// payout is marked completed.

import { calculateTDS, toPaise } from './gst'
import { listCommissionEntries, type CommissionEntry, type DbClient } from './commission'

export type PayoutStatus = 'pending' | 'processing' | 'completed' | 'failed'

export interface Payout {
  id: string
  workspace_id: string
  partner_id: string
  period_start: string
  period_end: string
  gross_amount: number
  gross_amount_paise: number
  tds_amount: number
  tds_amount_paise: number
  net_amount: number
  net_amount_paise: number
  status: PayoutStatus
  method: string | null
  reference: string | null
  notes: string | null
  created_at: string
  updated_at: string
  paid_at: string | null
}

export interface PayoutPlan {
  partnerId: string
  entryIds: string[]
  grossPaise: number
  tdsPaise: number
  netPaise: number
  tdsRatePercent: number
}

/** TDS section for a partner commission: 194H, commission and brokerage. */
export const TDS_SECTION = '194H'

/**
 * What a payout of these entries would be.
 *
 * Only approved, unreserved entries are payable. TDS comes from the shared
 * GST/TDS rules in lib/gst.ts, so the rate is not restated here.
 */
export function planPayout(
  entries: CommissionEntry[],
  params: {
    partnerId: string
    periodStart?: string | null
    periodEnd?: string | null
    tdsRatePercent?: number
  },
): PayoutPlan {
  const eligible = entries.filter(entry => {
    if (entry.partner_id !== params.partnerId) return false
    if (entry.status !== 'approved') return false
    if (entry.payout_id) return false
    if (params.periodStart && entry.created_at < params.periodStart) return false
    if (params.periodEnd && entry.created_at > `${params.periodEnd}T23:59:59.999Z`) return false
    return true
  })

  const grossPaise = eligible.reduce(
    (sum, entry) => sum + Number(entry.amount_paise ?? toPaise(entry.amount)),
    0,
  )

  const tds = calculateTDS(grossPaise / 100, TDS_SECTION, params.tdsRatePercent)
  const tdsPaise = tds ? toPaise(tds.amount) : 0

  return {
    partnerId: params.partnerId,
    entryIds: eligible.map(entry => entry.id),
    grossPaise,
    tdsPaise,
    netPaise: grossPaise - tdsPaise,
    tdsRatePercent: tds ? tds.rate : 0,
  }
}

/**
 * Create a payout for a partner and reserve its entries.
 *
 * If another payout claimed one of the entries in the meantime, the payout is
 * rolled back and the caller is told to retry — a commission is never paid
 * twice.
 */
export async function runPayout(
  db: DbClient,
  params: {
    workspaceId: string
    partnerId: string
    periodStart: string
    periodEnd: string
    method?: string | null
    reference?: string | null
    notes?: string | null
    tdsRatePercent?: number
  },
): Promise<Payout> {
  const entries = await listCommissionEntries(db, {
    workspaceId: params.workspaceId,
    partnerId: params.partnerId,
    status: 'approved',
  })

  const plan = planPayout(entries, {
    partnerId: params.partnerId,
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    tdsRatePercent: params.tdsRatePercent,
  })

  if (plan.entryIds.length === 0) {
    throw new Error('[payout] no approved commissions to pay for this partner and period')
  }

  const now = new Date().toISOString()
  const { data: payout, error } = await db
    .from('payouts')
    .insert({
      workspace_id: params.workspaceId,
      partner_id: params.partnerId,
      period_start: params.periodStart,
      period_end: params.periodEnd,
      gross_amount: plan.grossPaise / 100,
      gross_amount_paise: plan.grossPaise,
      tds_amount: plan.tdsPaise / 100,
      tds_amount_paise: plan.tdsPaise,
      net_amount: plan.netPaise / 100,
      net_amount_paise: plan.netPaise,
      status: 'pending',
      method: params.method ?? null,
      reference: params.reference ?? null,
      notes: params.notes ?? null,
      created_at: now,
      updated_at: now,
    })
    .select()
    .single()
  if (error) throw new Error(`[payout] failed to create payout: ${error.message}`)

  const { data: claimed, error: claimError } = await db
    .from('commission_entries')
    .update({ payout_id: payout.id, updated_at: now })
    .eq('workspace_id', params.workspaceId)
    .in('id', plan.entryIds)
    .is('payout_id', null)
    .select('id')
  if (claimError) throw new Error(`[payout] failed to reserve commissions: ${claimError.message}`)

  if ((claimed ?? []).length !== plan.entryIds.length) {
    await db.from('payouts').delete().eq('id', payout.id)
    throw new Error('[payout] commissions were claimed by another payout, retry')
  }

  return payout as Payout
}

export async function listPayouts(
  db: DbClient,
  { workspaceId, partnerId }: { workspaceId: string; partnerId?: string | null },
): Promise<Payout[]> {
  let query = db.from('payouts').select('*').eq('workspace_id', workspaceId)
  if (partnerId) query = query.eq('partner_id', partnerId)
  const { data, error } = await query.order('created_at', { ascending: false })
  if (error) throw new Error(`[payout] failed to list payouts: ${error.message}`)
  return (data ?? []) as Payout[]
}

/**
 * Move a payout along its lifecycle.
 *
 * 'completed' marks its commissions paid. 'failed' releases them again so the
 * partner can be paid on the next run.
 */
export async function updatePayoutStatus(
  db: DbClient,
  params: {
    workspaceId: string
    payoutId: string
    status: PayoutStatus
    reference?: string | null
    method?: string | null
    notes?: string | null
  },
): Promise<Payout | null> {
  const { data: payout, error } = await db
    .from('payouts')
    .select('*')
    .eq('id', params.payoutId)
    .eq('workspace_id', params.workspaceId)
    .maybeSingle()
  if (error) throw new Error(`[payout] failed to load payout: ${error.message}`)
  if (!payout) return null

  const now = new Date().toISOString()
  const completed = params.status === 'completed'

  const { data: updated, error: updateError } = await db
    .from('payouts')
    .update({
      status: params.status,
      reference: params.reference ?? payout.reference,
      method: params.method ?? payout.method,
      notes: params.notes ?? payout.notes,
      paid_at: completed ? now : payout.paid_at,
      updated_at: now,
    })
    .eq('id', params.payoutId)
    .eq('workspace_id', params.workspaceId)
    .select()
    .single()
  if (updateError) throw new Error(`[payout] failed to update payout: ${updateError.message}`)

  if (completed) {
    const { error: paidError } = await db
      .from('commission_entries')
      .update({ status: 'paid', paid_at: now, updated_at: now })
      .eq('workspace_id', params.workspaceId)
      .eq('payout_id', params.payoutId)
      .neq('status', 'paid')
    if (paidError) throw new Error(`[payout] failed to mark commissions paid: ${paidError.message}`)
  } else if (params.status === 'failed') {
    const { error: releaseError } = await db
      .from('commission_entries')
      .update({ payout_id: null, updated_at: now })
      .eq('workspace_id', params.workspaceId)
      .eq('payout_id', params.payoutId)
    if (releaseError) throw new Error(`[payout] failed to release commissions: ${releaseError.message}`)
  }

  return updated as Payout
}
