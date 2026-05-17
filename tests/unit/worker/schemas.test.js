import { describe, it, expect } from '@jest/globals'

const { z } = await import('zod')

const passwordRule = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one number')
  .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character')

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
})

const SignupSchema = z.object({
  email: z.string().email(),
  password: passwordRule,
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

  it('rejects empty password', () => {
    const result = LoginSchema.safeParse({ email: 'test@example.com', password: '' })
    expect(result.success).toBe(false)
  })

  it('accepts valid signup input', () => {
    const result = SignupSchema.safeParse({
      email: 'user@example.com',
      password: 'Secure1@pass',
      fullName: 'John Doe',
      businessName: 'Acme Corp',
    })
    expect(result.success).toBe(true)
  })

  it('rejects signup without fullName', () => {
    const result = SignupSchema.safeParse({
      email: 'user@example.com',
      password: 'Secure1@pass',
    })
    expect(result.success).toBe(false)
  })

  it('rejects signup password without uppercase', () => {
    const result = SignupSchema.safeParse({ email: 'u@e.com', password: 'lower1@x', fullName: 'A B' })
    expect(result.success).toBe(false)
  })

  it('rejects signup password without lowercase', () => {
    const result = SignupSchema.safeParse({ email: 'u@e.com', password: 'UPPER1@X', fullName: 'A B' })
    expect(result.success).toBe(false)
  })

  it('rejects signup password without digit', () => {
    const result = SignupSchema.safeParse({ email: 'u@e.com', password: 'Upper@xx', fullName: 'A B' })
    expect(result.success).toBe(false)
  })

  it('rejects signup password without special char', () => {
    const result = SignupSchema.safeParse({ email: 'u@e.com', password: 'Upper1xxy', fullName: 'A B' })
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
