// Settlement reports (KAN-122).
//
// One row per partner: what they brought in (sales and referrals), what they
// earned in commission, how much of it is approved, paid and still pending,
// and the TDS already deducted on the payouts.
//
// The figures are paise inside and rupees in the report, so the CSV a partner
// downloads is the same number the payout made.

import { toPaise } from './gst'
import { listCommissionEntries, summarizeCommissions, type CommissionEntry, type DbClient } from './commission'
import type { Payout } from './payout'

export interface PartnerRef {
  id: string
  member_name: string
}

export interface SettlementReportRow {
  partner_id: string
  partner_name: string
  /** Base value of the sales this partner is credited on. */
  sales_paise: number
  /** Base value of the sales this partner referred. */
  referral_sales_paise: number
  commission_earned_paise: number
  approved_paise: number
  paid_paise: number
  pending_paise: number
  tds_paise: number
  net_paid_paise: number
}

export interface SettlementReport {
  period: { from: string | null; to: string | null }
  rows: SettlementReportRow[]
  totals: SettlementReportRow
}

/**
 * Build the report from raw rows. Pure, so the arithmetic is testable
 * without a database.
 */
export function buildSettlementReport(
  partners: PartnerRef[],
  entries: CommissionEntry[],
  payouts: Payout[],
): SettlementReportRow[] {
  const rows = new Map<string, SettlementReportRow>()

  for (const partner of partners) {
    rows.set(partner.id, {
      partner_id: partner.id,
      partner_name: partner.member_name,
      sales_paise: 0,
      referral_sales_paise: 0,
      commission_earned_paise: 0,
      approved_paise: 0,
      paid_paise: 0,
      pending_paise: 0,
      tds_paise: 0,
      net_paid_paise: 0,
    })
  }

  const rowFor = (partnerId: string | null): SettlementReportRow | null => {
    if (!partnerId) return null
    let row = rows.get(partnerId)
    if (!row) {
      row = {
        partner_id: partnerId,
        partner_name: partnerId,
        sales_paise: 0,
        referral_sales_paise: 0,
        commission_earned_paise: 0,
        approved_paise: 0,
        paid_paise: 0,
        pending_paise: 0,
        tds_paise: 0,
        net_paid_paise: 0,
      }
      rows.set(partnerId, row)
    }
    return row
  }

  for (const entry of entries) {
    const row = rowFor(entry.partner_id)
    if (!row || entry.status === 'void') continue

    const base = Number(entry.base_amount_paise ?? toPaise(entry.base_amount))
    if (entry.source_type === 'sale') row.sales_paise += base
    else if (entry.source_type === 'referral') row.referral_sales_paise += base

    const amount = Number(entry.amount_paise ?? toPaise(entry.amount))
    row.commission_earned_paise += amount
    if (entry.status === 'pending') row.pending_paise += amount
    else if (entry.status === 'approved') row.approved_paise += amount
    else if (entry.status === 'paid') row.paid_paise += amount
  }

  for (const payout of payouts) {
    const row = rowFor(payout.partner_id)
    if (!row) continue
    row.tds_paise += Number(payout.tds_amount_paise ?? toPaise(payout.tds_amount))
    row.net_paid_paise += Number(payout.net_amount_paise ?? toPaise(payout.net_amount))
  }

  return [...rows.values()].sort((a, b) => b.commission_earned_paise - a.commission_earned_paise)
}

export function sumReportRows(rows: SettlementReportRow[]): SettlementReportRow {
  const totals: SettlementReportRow = {
    partner_id: '',
    partner_name: 'Total',
    sales_paise: 0,
    referral_sales_paise: 0,
    commission_earned_paise: 0,
    approved_paise: 0,
    paid_paise: 0,
    pending_paise: 0,
    tds_paise: 0,
    net_paid_paise: 0,
  }
  for (const row of rows) {
    totals.sales_paise += row.sales_paise
    totals.referral_sales_paise += row.referral_sales_paise
    totals.commission_earned_paise += row.commission_earned_paise
    totals.approved_paise += row.approved_paise
    totals.paid_paise += row.paid_paise
    totals.pending_paise += row.pending_paise
    totals.tds_paise += row.tds_paise
    totals.net_paid_paise += row.net_paid_paise
  }
  return totals
}

/** Rupees with two decimals — the format the CSV and the screen both use. */
function rupees(paise: number): string {
  return (paise / 100).toFixed(2)
}

const CSV_COLUMNS: Array<[keyof SettlementReportRow, string]> = [
  ['partner_name', 'Partner'],
  ['sales_paise', 'Sales (Rs)'],
  ['referral_sales_paise', 'Referral sales (Rs)'],
  ['commission_earned_paise', 'Commission earned (Rs)'],
  ['approved_paise', 'Approved (Rs)'],
  ['paid_paise', 'Paid (Rs)'],
  ['pending_paise', 'Pending (Rs)'],
  ['tds_paise', 'TDS (Rs)'],
  ['net_paid_paise', 'Net paid (Rs)'],
]

function csvField(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** The downloadable settlement report. Excel reads this CSV as-is. */
export function settlementReportCsv(rows: SettlementReportRow[]): string {
  const header = CSV_COLUMNS.map(([, label]) => csvField(label)).join(',')
  const body = rows.map(row =>
    CSV_COLUMNS.map(([key]) =>
      csvField(key === 'partner_name' ? row.partner_name : rupees(Number(row[key] ?? 0))),
    ).join(','),
  )
  return [header, ...body].join('\n')
}

/** The whole report: rows, totals and the period it covers. */
export async function getSettlementReport(
  db: DbClient,
  params: { workspaceId: string; from?: string | null; to?: string | null; partnerId?: string | null },
): Promise<SettlementReport> {
  const { data: members, error: memberError } = await db
    .from('workspace_members')
    .select('id, member_name')
    .eq('workspace_id', params.workspaceId)
  if (memberError) throw new Error(`[reports] failed to load partners: ${memberError.message}`)

  const entries = await listCommissionEntries(db, {
    workspaceId: params.workspaceId,
    partnerId: params.partnerId ?? undefined,
    from: params.from ?? null,
    to: params.to ?? null,
  })

  const { data: payoutRows, error: payoutError } = await db
    .from('payouts')
    .select('*')
    .eq('workspace_id', params.workspaceId)
    .order('created_at', { ascending: false })
  if (payoutError) throw new Error(`[reports] failed to load payouts: ${payoutError.message}`)

  const payouts = (payoutRows ?? []).filter((payout: Payout) => {
    if (params.partnerId && payout.partner_id !== params.partnerId) return false
    if (params.from && payout.period_end < params.from) return false
    if (params.to && payout.period_start > params.to) return false
    return true
  })

  const rows = buildSettlementReport((members ?? []) as PartnerRef[], entries, payouts)

  return {
    period: { from: params.from ?? null, to: params.to ?? null },
    rows,
    totals: sumReportRows(rows),
  }
}

/** Commission totals per status, for the summary card. */
export async function getCommissionStatusSummary(
  db: DbClient,
  params: { workspaceId: string; partnerId?: string | null; from?: string | null; to?: string | null },
) {
  const entries = await listCommissionEntries(db, params)
  return summarizeCommissions(entries)
}
