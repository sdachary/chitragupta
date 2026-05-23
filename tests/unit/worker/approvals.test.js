import { describe, it, expect } from '@jest/globals'

const { z } = await import('zod')

const SettlementScheduleSchema = z.object({
  frequency: z.enum(['weekly', 'monthly', 'quarterly']),
  day_of_week: z.number().min(0).max(6).optional(),
  day_of_month: z.number().min(1).max(31).optional(),
  is_active: z.boolean().default(true),
})

const ApprovalRequestSchema = z.object({
  transaction_id: z.string().uuid(),
  requested_by: z.string().uuid(),
  approved_by: z.string().uuid().nullable().optional(),
  status: z.enum(['pending', 'approved', 'rejected']).default('pending'),
  notes: z.string().max(1000).optional(),
})

const WebhookRetrySchema = z.object({
  webhook_id: z.string().uuid(),
  retry_count: z.number().int().min(0).max(10),
  last_error: z.string().optional(),
  next_retry_at: z.string().optional(),
})

describe('Approvals: Settlement Schedule Schema', () => {
  it('accepts valid weekly schedule', () => {
    const result = SettlementScheduleSchema.safeParse({
      frequency: 'weekly',
      day_of_week: 1,
      is_active: true,
    })
    expect(result.success).toBe(true)
  })

  it('accepts valid monthly schedule', () => {
    const result = SettlementScheduleSchema.safeParse({
      frequency: 'monthly',
      day_of_month: 15,
    })
    expect(result.success).toBe(true)
  })

  it('accepts valid quarterly schedule', () => {
    const result = SettlementScheduleSchema.safeParse({
      frequency: 'quarterly',
      day_of_month: 1,
    })
    expect(result.success).toBe(true)
  })

  it('rejects invalid frequency', () => {
    const result = SettlementScheduleSchema.safeParse({
      frequency: 'yearly',
    })
    expect(result.success).toBe(false)
  })

  it('rejects day_of_week outside 0-6', () => {
    const result = SettlementScheduleSchema.safeParse({
      frequency: 'weekly',
      day_of_week: 7,
    })
    expect(result.success).toBe(false)
  })

  it('rejects day_of_month outside 1-31', () => {
    const result = SettlementScheduleSchema.safeParse({
      frequency: 'monthly',
      day_of_month: 0,
    })
    expect(result.success).toBe(false)
  })

  it('defaults is_active to true', () => {
    const result = SettlementScheduleSchema.safeParse({
      frequency: 'monthly',
      day_of_month: 1,
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.is_active).toBe(true)
    }
  })
})

describe('Approvals: Approval Request Schema', () => {
  it('accepts valid pending request', () => {
    const result = ApprovalRequestSchema.safeParse({
      transaction_id: '00000000-0000-0000-0000-000000000001',
      requested_by: '00000000-0000-0000-0000-000000000002',
    })
    expect(result.success).toBe(true)
  })

  it('accepts approved request with notes', () => {
    const result = ApprovalRequestSchema.safeParse({
      transaction_id: '00000000-0000-0000-0000-000000000001',
      requested_by: '00000000-0000-0000-0000-000000000002',
      approved_by: '00000000-0000-0000-0000-000000000003',
      status: 'approved',
      notes: 'Approved after review',
    })
    expect(result.success).toBe(true)
  })

  it('rejects invalid transaction_id', () => {
    const result = ApprovalRequestSchema.safeParse({
      transaction_id: 'not-a-uuid',
      requested_by: '00000000-0000-0000-0000-000000000002',
    })
    expect(result.success).toBe(false)
  })

  it('rejects invalid status', () => {
    const result = ApprovalRequestSchema.safeParse({
      transaction_id: '00000000-0000-0000-0000-000000000001',
      requested_by: '00000000-0000-0000-0000-000000000002',
      status: 'invalid',
    })
    expect(result.success).toBe(false)
  })

  it('rejects notes exceeding 1000 chars', () => {
    const result = ApprovalRequestSchema.safeParse({
      transaction_id: '00000000-0000-0000-0000-000000000001',
      requested_by: '00000000-0000-0000-0000-000000000002',
      notes: 'x'.repeat(1001),
    })
    expect(result.success).toBe(false)
  })

  it('defaults status to pending', () => {
    const result = ApprovalRequestSchema.safeParse({
      transaction_id: '00000000-0000-0000-0000-000000000001',
      requested_by: '00000000-0000-0000-0000-000000000002',
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.status).toBe('pending')
    }
  })
})

describe('Approvals: Webhook Retry Schema', () => {
  it('accepts valid retry entry', () => {
    const result = WebhookRetrySchema.safeParse({
      webhook_id: '00000000-0000-0000-0000-000000000001',
      retry_count: 0,
    })
    expect(result.success).toBe(true)
  })

  it('rejects retry_count above 10', () => {
    const result = WebhookRetrySchema.safeParse({
      webhook_id: '00000000-0000-0000-0000-000000000001',
      retry_count: 15,
    })
    expect(result.success).toBe(false)
  })

  it('rejects negative retry_count', () => {
    const result = WebhookRetrySchema.safeParse({
      webhook_id: '00000000-0000-0000-0000-000000000001',
      retry_count: -1,
    })
    expect(result.success).toBe(false)
  })

  it('accepts retry with error info', () => {
    const result = WebhookRetrySchema.safeParse({
      webhook_id: '00000000-0000-0000-0000-000000000001',
      retry_count: 3,
      last_error: 'Connection timeout',
      next_retry_at: '2026-05-24T00:00:00Z',
    })
    expect(result.success).toBe(true)
  })
})
