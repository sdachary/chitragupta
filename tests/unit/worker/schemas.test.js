import { describe, it, expect } from '@jest/globals'

const { z } = await import('zod')

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
})

const SignupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  fullName: z.string().min(2),
  businessName: z.string().min(2).optional(),
})

const TransactionSchema = z.object({
  type: z.enum(['INCOME', 'EXPENSE', 'INVESTMENT', 'WITHDRAWAL']),
  amount: z.number().positive(),
  description: z.string().min(1).max(500),
  transaction_date: z.string().optional(),
  category: z.string().optional(),
})

describe('Auth Validation Schemas', () => {
  it('accepts valid login input', () => {
    const result = LoginSchema.safeParse({ email: 'test@example.com', password: 'password123' })
    expect(result.success).toBe(true)
  })

  it('rejects invalid email', () => {
    const result = LoginSchema.safeParse({ email: 'not-an-email', password: 'password123' })
    expect(result.success).toBe(false)
  })

  it('rejects short password', () => {
    const result = LoginSchema.safeParse({ email: 'test@example.com', password: '123' })
    expect(result.success).toBe(false)
  })

  it('accepts valid signup input', () => {
    const result = SignupSchema.safeParse({
      email: 'user@example.com',
      password: 'securePass1',
      fullName: 'John Doe',
      businessName: 'Acme Corp',
    })
    expect(result.success).toBe(true)
  })

  it('rejects signup without fullName', () => {
    const result = SignupSchema.safeParse({
      email: 'user@example.com',
      password: 'securePass1',
    })
    expect(result.success).toBe(false)
  })
})

describe('Transaction Validation Schema', () => {
  it('accepts valid transaction', () => {
    const result = TransactionSchema.safeParse({
      type: 'INCOME',
      amount: 5000,
      description: 'Client payment',
    })
    expect(result.success).toBe(true)
  })

  it('rejects zero amount', () => {
    const result = TransactionSchema.safeParse({
      type: 'EXPENSE',
      amount: 0,
      description: 'Test',
    })
    expect(result.success).toBe(false)
  })

  it('rejects negative amount', () => {
    const result = TransactionSchema.safeParse({
      type: 'INCOME',
      amount: -100,
      description: 'Negative test',
    })
    expect(result.success).toBe(false)
  })

  it('rejects invalid type', () => {
    const result = TransactionSchema.safeParse({
      type: 'INVALID',
      amount: 100,
      description: 'Test',
    })
    expect(result.success).toBe(false)
  })

  it('rejects empty description', () => {
    const result = TransactionSchema.safeParse({
      type: 'WITHDRAWAL',
      amount: 1000,
      description: '',
    })
    expect(result.success).toBe(false)
  })
})
