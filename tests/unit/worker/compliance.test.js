import { describe, it, expect } from '@jest/globals'

const { z } = await import('zod')

const GstConfigSchema = z.object({
  gstin: z.string().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/).optional(),
  business_name: z.string().min(1).optional(),
  address: z.string().optional(),
  is_registered: z.boolean().default(false),
  filing_frequency: z.enum(['monthly', 'quarterly']).default('monthly'),
})

const TdsSchema = z.object({
  section: z.enum(['194J', '194H', '194C', '194I', '194DA', '194']),
  rate: z.number().min(0).max(50),
  amount: z.number().positive(),
  party_name: z.string().min(1),
  pan: z.string().regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/).optional(),
})

const InvoiceSchema = z.object({
  transaction_id: z.string().uuid(),
  invoice_type: z.enum(['regular', 'bill_of_supply', 'export', 'sez', 'nil_rated', 'reverse_charge']).default('regular'),
  recipient_name: z.string().min(1),
  recipient_gstin: z.string().optional(),
  items: z.array(z.object({
    description: z.string().min(1),
    quantity: z.number().positive(),
    rate: z.number().positive(),
    hsn_sac: z.string().optional(),
    gst_rate: z.number().min(0).max(100).optional(),
  })).min(1),
})

const RecurringTransactionSchema = z.object({
  type: z.enum(['income', 'expense', 'investment', 'withdrawal']),
  amount: z.number().positive(),
  description: z.string().min(1).max(500),
  frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  partner_id: z.string().uuid().nullable().optional(),
  service_id: z.string().uuid().nullable().optional(),
  day_of_month: z.number().min(1).max(31).optional(),
  max_occurrences: z.number().positive().optional(),
  end_date: z.string().optional(),
})

const CustomReportSchema = z.object({
  filters: z.object({
    dateRange: z.object({ start: z.string(), end: z.string() }).optional(),
    types: z.array(z.enum(['income', 'expense', 'investment', 'withdrawal', 'settlement'])).optional(),
    partners: z.array(z.string().uuid()).optional(),
    services: z.array(z.string().uuid()).optional(),
  }),
  groupBy: z.enum(['day', 'week', 'month', 'quarter', 'year', 'partner', 'service', 'category']).optional(),
  metrics: z.array(z.enum(['total_amount', 'count', 'average', 'min', 'max'])).default(['total_amount']),
})

describe('Compliance: GST Config Schema', () => {
  it('accepts valid registered GST config', () => {
    const result = GstConfigSchema.safeParse({
      gstin: '27AAJPL1303G1Z8',
      business_name: 'Test Business',
      is_registered: true,
      filing_frequency: 'monthly',
    })
    expect(result.success).toBe(true)
  })

  it('accepts unregistered GST config without GSTIN', () => {
    const result = GstConfigSchema.safeParse({
      is_registered: false,
    })
    expect(result.success).toBe(true)
  })

  it('rejects invalid GSTIN format', () => {
    const result = GstConfigSchema.safeParse({
      gstin: 'invalid-gstin',
      is_registered: true,
    })
    expect(result.success).toBe(false)
  })

  it('rejects invalid filing frequency', () => {
    const result = GstConfigSchema.safeParse({
      filing_frequency: 'yearly',
    })
    expect(result.success).toBe(false)
  })
})

describe('Compliance: TDS Schema', () => {
  it('accepts valid TDS entry', () => {
    const result = TdsSchema.safeParse({
      section: '194J',
      rate: 10,
      amount: 50000,
      party_name: 'Vendor Name',
      pan: 'AAAPL1234C',
    })
    expect(result.success).toBe(true)
  })

  it('rejects invalid section', () => {
    const result = TdsSchema.safeParse({
      section: 'INVALID',
      rate: 10,
      amount: 50000,
      party_name: 'Vendor',
    })
    expect(result.success).toBe(false)
  })

  it('rejects negative TDS amount', () => {
    const result = TdsSchema.safeParse({
      section: '194C',
      rate: 1,
      amount: -100,
      party_name: 'Vendor',
    })
    expect(result.success).toBe(false)
  })

  it('rejects TDS rate above 50%', () => {
    const result = TdsSchema.safeParse({
      section: '194H',
      rate: 75,
      amount: 1000,
      party_name: 'Vendor',
    })
    expect(result.success).toBe(false)
  })

  it('rejects invalid PAN format', () => {
    const result = TdsSchema.safeParse({
      section: '194',
      rate: 10,
      amount: 1000,
      party_name: 'Vendor',
      pan: 'invalid-pan',
    })
    expect(result.success).toBe(false)
  })
})

describe('Compliance: Invoice Schema', () => {
  it('accepts valid invoice', () => {
    const result = InvoiceSchema.safeParse({
      transaction_id: '00000000-0000-0000-0000-000000000001',
      recipient_name: 'Client Name',
      items: [{ description: 'Consulting', quantity: 1, rate: 50000 }],
    })
    expect(result.success).toBe(true)
  })

  it('rejects invoice without items', () => {
    const result = InvoiceSchema.safeParse({
      transaction_id: '00000000-0000-0000-0000-000000000001',
      recipient_name: 'Client',
      items: [],
    })
    expect(result.success).toBe(false)
  })

  it('accepts invoice with GST details', () => {
    const result = InvoiceSchema.safeParse({
      transaction_id: '00000000-0000-0000-0000-000000000001',
      recipient_name: 'Client',
      recipient_gstin: '27AAJPL1303G1Z8',
      invoice_type: 'regular',
      items: [{ description: 'Product', quantity: 2, rate: 1000, hsn_sac: '8471', gst_rate: 18 }],
    })
    expect(result.success).toBe(true)
  })

  it('accepts bill of supply type', () => {
    const result = InvoiceSchema.safeParse({
      transaction_id: '00000000-0000-0000-0000-000000000001',
      recipient_name: 'Client',
      invoice_type: 'bill_of_supply',
      items: [{ description: 'Service', quantity: 1, rate: 10000 }],
    })
    expect(result.success).toBe(true)
  })
})

describe('Compliance: Recurring Transaction Schema', () => {
  it('accepts valid monthly recurring', () => {
    const result = RecurringTransactionSchema.safeParse({
      type: 'expense',
      amount: 5000,
      description: 'Monthly rent',
      frequency: 'monthly',
      day_of_month: 1,
      max_occurrences: 12,
    })
    expect(result.success).toBe(true)
  })

  it('rejects invalid frequency', () => {
    const result = RecurringTransactionSchema.safeParse({
      type: 'income',
      amount: 1000,
      description: 'Test',
      frequency: 'biweekly',
    })
    expect(result.success).toBe(false)
  })

  it('rejects zero amount', () => {
    const result = RecurringTransactionSchema.safeParse({
      type: 'income',
      amount: 0,
      description: 'Test',
      frequency: 'monthly',
    })
    expect(result.success).toBe(false)
  })

  it('accepts recurring with end date', () => {
    const result = RecurringTransactionSchema.safeParse({
      type: 'income',
      amount: 10000,
      description: 'Quarterly bonus',
      frequency: 'yearly',
      end_date: '2027-12-31',
      max_occurrences: 5,
    })
    expect(result.success).toBe(true)
  })

  it('rejects day_of_month outside 1-31', () => {
    const result = RecurringTransactionSchema.safeParse({
      type: 'expense',
      amount: 1000,
      description: 'Test',
      frequency: 'monthly',
      day_of_month: 32,
    })
    expect(result.success).toBe(false)
  })
})

describe('Compliance: Custom Report Schema', () => {
  it('accepts valid report config', () => {
    const result = CustomReportSchema.safeParse({
      filters: {
        dateRange: { start: '2026-01-01', end: '2026-03-31' },
        types: ['income', 'expense'],
      },
      groupBy: 'month',
      metrics: ['total_amount', 'count'],
    })
    expect(result.success).toBe(true)
  })

  it('accepts report with partner and service filters', () => {
    const result = CustomReportSchema.safeParse({
      filters: {
        partners: ['00000000-0000-0000-0000-000000000001'],
        services: ['00000000-0000-0000-0000-000000000002'],
      },
      metrics: ['total_amount'],
    })
    expect(result.success).toBe(true)
  })

  it('rejects invalid groupBy value', () => {
    const result = CustomReportSchema.safeParse({
      filters: {},
      groupBy: 'invalid',
    })
    expect(result.success).toBe(false)
  })

  it('rejects invalid transaction type filter', () => {
    const result = CustomReportSchema.safeParse({
      filters: { types: ['invalid_type'] },
    })
    expect(result.success).toBe(false)
  })

  it('defaults metrics to total_amount', () => {
    const result = CustomReportSchema.safeParse({ filters: {} })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.metrics).toEqual(['total_amount'])
    }
  })
})
