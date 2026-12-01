// Settlement reports (KAN-122).
import { describe, it, expect } from 'vitest'
import { buildSettlementReport, getSettlementReport, settlementReportCsv, sumReportRows } from './reports'
import { fromPaise, type CommissionEntry } from './commission'
import type { Payout } from './payout'
import { createFakeDb } from '../tests/helpers/fake-db'

const entry = (overrides: Partial<CommissionEntry> = {}): CommissionEntry =>
  ({
    id: 'e1',
    workspace_id: 'w1',
    partner_id: 'partner-1',
    rule_id: null,
    source_type: 'sale',
    source_id: 'sale-1',
    base_amount: 10000,
    base_amount_paise: 1000000,
    rate: 2,
    amount: 200,
    amount_paise: 20000,
    status: 'approved',
    period_start: '2026-12-01',
    period_end: '2026-12-01',
    payout_id: null,
    notes: null,
    created_at: '2026-12-05T00:00:00.000Z',
    updated_at: '2026-12-05T00:00:00.000Z',
    approved_at: null,
    paid_at: null,
    ...overrides,
  }) as CommissionEntry

const payout = (overrides: Partial<Payout> = {}): Payout =>
  ({
    id: 'p1',
    workspace_id: 'w1',
    partner_id: 'partner-1',
    period_start: '2026-12-01',
    period_end: '2026-12-31',
    gross_amount: 200,
    gross_amount_paise: 20000,
    tds_amount: 10,
    tds_amount_paise: 1000,
    net_amount: 190,
    net_amount_paise: 19000,
    status: 'completed',
    method: 'bank',
    reference: null,
    notes: null,
    created_at: '2026-12-31T00:00:00.000Z',
    updated_at: '2026-12-31T00:00:00.000Z',
    paid_at: '2026-12-31T00:00:00.000Z',
    ...overrides,
  }) as Payout

describe('buildSettlementReport', () => {
  it('splits the money by partner and status', () => {
    const rows = buildSettlementReport(
      [{ id: 'partner-1', member_name: 'Asha' }, { id: 'partner-2', member_name: 'Biju' }],
      [
        entry({ id: 'e1', partner_id: 'partner-1', status: 'pending' }),
        entry({ id: 'e2', partner_id: 'partner-1', status: 'paid', source_type: 'referral' }),
        entry({ id: 'e3', partner_id: 'partner-2', status: 'approved' }),
      ],
      [payout()],
    )

    const asha = rows.find(row => row.partner_id === 'partner-1')
    expect(asha).toMatchObject({
      partner_name: 'Asha',
      sales_paise: 1000000,
      referral_sales_paise: 1000000,
      commission_earned_paise: 40000,
      approved_paise: 0,
      paid_paise: 20000,
      pending_paise: 20000,
      tds_paise: 1000,
      net_paid_paise: 19000,
    })

    const biju = rows.find(row => row.partner_id === 'partner-2')
    expect(biju?.approved_paise).toBe(20000)
    expect(biju?.pending_paise).toBe(0)
  })

  it('leaves out voided commissions', () => {
    const rows = buildSettlementReport(
      [{ id: 'partner-1', member_name: 'Asha' }],
      [entry({ status: 'void' })],
      [],
    )
    expect(rows[0].commission_earned_paise).toBe(0)
  })

  it('totals the rows', () => {
    const rows = buildSettlementReport(
      [{ id: 'partner-1', member_name: 'Asha' }, { id: 'partner-2', member_name: 'Biju' }],
      [entry({ partner_id: 'partner-1' }), entry({ id: 'e2', partner_id: 'partner-2' })],
      [],
    )
    const totals = sumReportRows(rows)
    expect(totals.commission_earned_paise).toBe(40000)
    expect(totals.partner_name).toBe('Total')
  })
})

describe('settlementReportCsv', () => {
  it('writes rupees with two decimals', () => {
    const rows = buildSettlementReport(
      [{ id: 'partner-1', member_name: 'Asha' }],
      [entry()],
      [],
    )
    const csv = settlementReportCsv(rows)
    const [header, line] = csv.split('\n')
    expect(header).toContain('Partner')
    expect(header).toContain('Commission earned (Rs)')
    expect(line).toContain('Asha')
    expect(line).toContain('200.00')
  })

  it('escapes a comma in a name', () => {
    const rows = buildSettlementReport(
      [{ id: 'partner-1', member_name: 'Asha, Kumari' }],
      [],
      [],
    )
    expect(settlementReportCsv(rows)).toContain('"Asha, Kumari"')
  })
})

describe('getSettlementReport', () => {
  it('reads partners, commissions and payouts', async () => {
    const db = createFakeDb({
      workspace_members: [{ id: 'partner-1', workspace_id: 'w1', member_name: 'Asha' }],
      commission_entries: [entry()],
      payouts: [payout()],
    })

    const report = await getSettlementReport(db as never, {
      workspaceId: 'w1',
      from: '2026-12-01',
      to: '2026-12-31',
    })

    expect(report.rows).toHaveLength(1)
    expect(report.rows[0].commission_earned_paise).toBe(20000)
    expect(report.totals.net_paid_paise).toBe(19000)
    expect(report.period).toEqual({ from: '2026-12-01', to: '2026-12-31' })
  })
})

describe('report money', () => {
  it('keeps paise and rupees in step', () => {
    expect(fromPaise(20000)).toBe(200)
  })
})
