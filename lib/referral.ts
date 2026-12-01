// Referral / affiliate management (KAN-117).
//
// A referral is a code a partner hands out. When a sale arrives with that
// code, the partner earns a referral commission — but only if the sale lands
// inside the attribution window (7, 15 or 30 days after the click).
//
// The commission itself is written to the shared ledger in lib/commission.ts,
// so referrals, sales and payouts all settle from one table.

import {
  computeCommissionPaise,
  recordCommission,
  type CommissionEntry,
  type CommissionRule,
  type DbClient,
} from './commission'

/** No I/O/0/1 — a code gets read out loud and typed by hand. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export const ATTRIBUTION_WINDOWS = [7, 15, 30] as const

export type AttributionWindow = (typeof ATTRIBUTION_WINDOWS)[number]

export type ReferralStatus = 'active' | 'paused' | 'expired'

export interface Referral {
  id: string
  workspace_id: string
  partner_id: string | null
  code: string
  referrer_name: string
  referrer_phone: string | null
  attribution_window_days: number
  commission_type: 'percentage' | 'fixed'
  rate: number
  fixed_amount: number
  status: ReferralStatus
  total_referred: number
  total_earned: number
  last_clicked_at: string | null
  created_at: string
  updated_at: string
}

export interface ReferralAttribution {
  referral: Referral
  attributed: boolean
  reason: 'ok' | 'not_found' | 'inactive' | 'outside_window' | 'already_attributed'
  entry: CommissionEntry | null
}

/** A code the shop can read out: uppercase, no ambiguous characters. */
export function generateReferralCode(random: () => number = Math.random, length = 6): string {
  let code = ''
  for (let i = 0; i < length; i++) {
    code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length) % CODE_ALPHABET.length]
  }
  return code
}

export function normalizeReferralCode(code: string): string {
  return (code ?? '').trim().toUpperCase()
}

export function isValidReferralCode(code: string): boolean {
  return /^[A-Z0-9]{4,12}$/.test(normalizeReferralCode(code))
}

/** Snap a requested window to one of the three supported ones. */
export function normalizeAttributionWindow(days: number | null | undefined): AttributionWindow {
  if (days === null || days === undefined) return 30
  const wanted = Number(days)
  if (!Number.isFinite(wanted)) return 30
  return ATTRIBUTION_WINDOWS.reduce((best, window) =>
    Math.abs(window - wanted) < Math.abs(best - wanted) ? window : best,
  ) as AttributionWindow
}

/**
 * Is a conversion still inside the attribution window?
 *
 * The window runs from the click (last_clicked_at) to the conversion. A sale
 * that lands a day late still counts; one that lands a month later does not.
 */
export function isWithinAttributionWindow(
  clickedAt: string,
  convertedAt: string,
  windowDays: number,
): boolean {
  const click = Date.parse(clickedAt)
  const conversion = Date.parse(convertedAt)
  if (!Number.isFinite(click) || !Number.isFinite(conversion)) return false
  if (conversion < click) return false
  return (conversion - click) <= windowDays * 24 * 60 * 60 * 1000
}

/** The commission rule a referral implies. */
export function referralRule(referral: Referral): CommissionRule {
  return {
    partner_id: referral.partner_id,
    name: `Referral ${referral.code}`,
    commission_type: referral.commission_type,
    rate: Number(referral.rate ?? 0),
    fixed_amount: Number(referral.fixed_amount ?? 0),
    basis: 'sale_value',
  }
}

/** What a referral earns on a sale, in paise. */
export function computeReferralCommissionPaise(referral: Referral, saleAmountPaise: number): number {
  return computeCommissionPaise(referralRule(referral), saleAmountPaise)
}

export async function listReferrals(
  db: DbClient,
  { workspaceId, partnerId }: { workspaceId: string; partnerId?: string | null },
): Promise<Referral[]> {
  let query = db.from('referrals').select('*').eq('workspace_id', workspaceId)
  if (partnerId) query = query.eq('partner_id', partnerId)
  const { data, error } = await query.order('created_at', { ascending: false })
  if (error) throw new Error(`[referral] failed to list referrals: ${error.message}`)
  return (data ?? []) as Referral[]
}

export async function findReferralByCode(
  db: DbClient,
  { workspaceId, code }: { workspaceId: string; code: string },
): Promise<Referral | null> {
  const normalized = normalizeReferralCode(code)
  if (!normalized) return null
  const { data, error } = await db
    .from('referrals')
    .select('*')
    .eq('workspace_id', workspaceId)
    .ilike('code', normalized)
    .maybeSingle()
  if (error) throw new Error(`[referral] failed to find referral ${normalized}: ${error.message}`)
  return (data ?? null) as Referral | null
}

/**
 * Create a referral code for a partner. A generated code can clash, so it is
 * retried a few times before giving up.
 */
export async function createReferral(
  db: DbClient,
  params: {
    workspaceId: string
    partnerId: string
    code?: string | null
    referrerName: string
    referrerPhone?: string | null
    windowDays?: number | null
    commissionType?: 'percentage' | 'fixed'
    rate?: number
    fixedAmount?: number
  },
): Promise<Referral> {
  const now = new Date().toISOString()
  const requested = params.code ? normalizeReferralCode(params.code) : null
  if (requested && !isValidReferralCode(requested)) {
    throw new Error(`[referral] invalid referral code: ${requested}`)
  }

  const row = {
    workspace_id: params.workspaceId,
    partner_id: params.partnerId,
    referrer_name: params.referrerName.trim(),
    referrer_phone: params.referrerPhone ?? null,
    attribution_window_days: normalizeAttributionWindow(params.windowDays),
    commission_type: params.commissionType ?? 'percentage',
    rate: params.rate ?? 0,
    fixed_amount: params.fixedAmount ?? 0,
    status: 'active',
    created_at: now,
    updated_at: now,
  }

  if (requested) {
    const { data, error } = await db
      .from('referrals')
      .insert({ ...row, code: requested })
      .select()
      .single()
    if (error) throw new Error(`[referral] failed to create referral: ${error.message}`)
    return data as Referral
  }

  let lastError: Error | null = null
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await db
      .from('referrals')
      .insert({ ...row, code: generateReferralCode() })
      .select()
      .single()
    if (!error) return data as Referral
    lastError = new Error(`[referral] failed to create referral: ${error.message}`)
    if (!error.message.includes('duplicate')) break
  }
  throw lastError ?? new Error('[referral] failed to create referral')
}

/** Stamp the click: the attribution window starts here. */
export async function recordReferralClick(
  db: DbClient,
  { referralId, at }: { referralId: string; at?: string },
): Promise<void> {
  const now = at ?? new Date().toISOString()
  const { error } = await db
    .from('referrals')
    .update({ last_clicked_at: now, updated_at: now })
    .eq('id', referralId)
  if (error) throw new Error(`[referral] failed to record click: ${error.message}`)
}

/**
 * Attribute a sale to a referral code and credit the partner.
 *
 * Idempotent per sale: a sale id that already carries a referral commission
 * is never credited twice, so a retried request cannot double-pay.
 */
export async function attributeReferral(
  db: DbClient,
  params: {
    workspaceId: string
    code: string
    saleId: string
    saleAmountPaise: number
    at?: string
  },
): Promise<ReferralAttribution> {
  const referral = await findReferralByCode(db, { workspaceId: params.workspaceId, code: params.code })
  if (!referral) {
    throw new Error(`[referral] unknown referral code: ${normalizeReferralCode(params.code)}`)
  }
  if (referral.status !== 'active') {
    return { referral, attributed: false, reason: 'inactive', entry: null }
  }

  const { data: existing } = await db
    .from('commission_entries')
    .select('*')
    .eq('workspace_id', params.workspaceId)
    .eq('source_type', 'referral')
    .eq('source_id', params.saleId)
    .limit(1)
  if (existing && existing.length > 0) {
    return { referral, attributed: false, reason: 'already_attributed', entry: existing[0] as CommissionEntry }
  }

  const convertedAt = params.at ?? new Date().toISOString()
  const clickedAt = referral.last_clicked_at ?? referral.created_at
  if (!isWithinAttributionWindow(clickedAt, convertedAt, referral.attribution_window_days)) {
    return { referral, attributed: false, reason: 'outside_window', entry: null }
  }

  const rule = referralRule(referral)
  const entry = await recordCommission(db, {
    workspaceId: params.workspaceId,
    partnerId: referral.partner_id as string,
    rule,
    sourceType: 'referral',
    sourceId: params.saleId,
    baseAmountPaise: params.saleAmountPaise,
    periodStart: convertedAt.slice(0, 10),
    periodEnd: convertedAt.slice(0, 10),
    notes: `Referral ${referral.code}`,
    createdAt: convertedAt,
  })

  const { error: updateError } = await db
    .from('referrals')
    .update({
      total_referred: Number(referral.total_referred ?? 0) + 1,
      total_earned: Number(referral.total_earned ?? 0) + entry.amount,
      updated_at: new Date().toISOString(),
    })
    .eq('id', referral.id)
  if (updateError) {
    throw new Error(`[referral] failed to update referral totals: ${updateError.message}`)
  }

  return { referral, attributed: true, reason: 'ok', entry }
}

/** Commission a partner has earned through referrals but not yet paid. */
export async function referralPendingCommissionPaise(
  db: DbClient,
  { workspaceId, partnerId }: { workspaceId: string; partnerId: string },
): Promise<number> {
  const { data, error } = await db
    .from('commission_entries')
    .select('amount_paise, status')
    .eq('workspace_id', workspaceId)
    .eq('partner_id', partnerId)
    .eq('source_type', 'referral')
    .in('status', ['pending', 'approved'])
  if (error) throw new Error(`[referral] failed to read pending commission: ${error.message}`)
  return (data ?? []).reduce((sum, row) => sum + Number(row.amount_paise ?? 0), 0)
}
