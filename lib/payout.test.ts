// Payouts (KAN-121).
import { describe, it, expect } from 'vitest'
import { listPayouts, planPayout, runPayout, updatePayoutStatus } from './payout'
import { fromPaise, type CommissionEntry } from './commission'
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

describe('planPayout', () => {
  it('pays approved entries and deducts TDS under 194H', () => {
    const plan = planPayout([entry()], { partnerId: 'partner-1' })
    expect(plan.grossPaise).toBe(20000)
    expect(plan.tdsRatePercent).toBe(5)
    expect(plan.tdsPaise).toBe(1000)
    expect(plan.netPaise).toBe(19000)
    expect(plan.entryIds).toEqual(['e1'])
  })

  it('leaves out entries that are not payable', () => {
    const plan = planPayout(
      [
        entry({ id: 'e1', status: 'pending' }),
        entry({ id: 'e2', status: 'paid' }),
        entry({ id: 'e3', payout_id: 'payout-1' }),
        entry({ id: 'e4', partner_id: 'partner-2' }),
      ],
      { partnerId: 'partner-1' },
    )
    expect(plan.entryIds).toEqual([])
    expect(plan.grossPaise).toBe(0)
  })

  it('respects the period', () => {
    const plan = planPayout([entry()], {
      partnerId: 'partner-1',
      periodStart: '2026-12-06',
      periodEnd: '2026-12-31',
    })
    expect(plan.entryIds).toEqual([])
  })
})

describe('runPayout', () => {
  it('creates a payout and reserves its commissions', async () => {
    const db = createFakeDb({
      commission_entries: [entry()],
      payouts: [],
    })

    const payout = await runPayout(db as never, {
      workspaceId: 'w1',
      partnerId: 'partner-1',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
    })

    expect(payout.status).toBe('pending')
    expect(payout.gross_amount_paise).toBe(20000)
    expect(payout.tds_amount_paise).toBe(1000)
    expect(payout.net_amount_paise).toBe(19000)
    expect(db.tables.commission_entries[0].payout_id).toBe(payout.id)
    // reserved, not paid: money only moves when the payout completes
    expect(db.tables.commission_entries[0].status).toBe('approved')
  })

  it('refuses when there is nothing approved to pay', async () => {
    const db = createFakeDb({ commission_entries: [entry({ status: 'pending' })], payouts: [] })
    await expect(
      runPayout(db as never, {
        workspaceId: 'w1',
        partnerId: 'partner-1',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
      }),
    ).rejects.toThrow(/no approved commissions/)
    expect(db.tables.payouts).toHaveLength(0)
  })
})

describe('updatePayoutStatus', () => {
  it('marks the commissions paid when the payout completes', async () => {
    const db = createFakeDb({
      commission_entries: [entry()],
      payouts: [
        {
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
          status: 'pending',
          method: null,
          reference: null,
          notes: null,
          created_at: '2026-12-05T00:00:00.000Z',
          updated_at: '2026-12-05T00:00:00.000Z',
          paid_at: null,
        },
      ],
    })
    db.tables.commission_entries[0].payout_id = 'p1'

    const payout = await updatePayoutStatus(db as never, {
      workspaceId: 'w1',
      payoutId: 'p1',
      status: 'completed',
      reference: 'UTR123',
    })

    expect(payout?.status).toBe('completed')
    expect(payout?.paid_at).not.toBeNull()
    expect(db.tables.commission_entries[0].status).toBe('paid')
    expect(db.tables.commission_entries[0].paid_at).not.toBeNull()
  })

  it('releases the commissions when a payout fails', async () => {
    const db = createFakeDb({
      commission_entries: [entry({ payout_id: 'p1' })],
      payouts: [
        {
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
          status: 'processing',
          method: null,
          reference: null,
          notes: null,
          created_at: '2026-12-05T00:00:00.000Z',
          updated_at: '2026-12-05T00:00:00.000Z',
          paid_at: null,
        },
      ],
    })

    await updatePayoutStatus(db as never, { workspaceId: 'w1', payoutId: 'p1', status: 'failed' })

    expect(db.tables.commission_entries[0].payout_id).toBeNull()
    expect(db.tables.commission_entries[0].status).toBe('approved')
  })

  it('lists payouts for a workspace', async () => {
    const db = createFakeDb({ payouts: [] })
    expect(await listPayouts(db as never, { workspaceId: 'w1' })).toEqual([])
  })
})

describe('payout money', () => {
  it('keeps paise and rupees in step', () => {
    expect(fromPaise(19000)).toBe(190)
  })
})
