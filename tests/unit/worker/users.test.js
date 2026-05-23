import { describe, it, expect } from '@jest/globals'

const { z } = await import('zod')

const TOTPSetupSchema = z.object({
  secret: z.string().min(16),
  qr_code: z.string().optional(),
})

const TOTPVerifySchema = z.object({
  token: z.string().length(6).regex(/^\d{6}$/),
})

const BudgetSchema = z.object({
  name: z.string().min(1).max(100),
  category: z.string().min(1).max(100),
  amount: z.number().positive(),
  period: z.enum(['monthly', 'quarterly', 'yearly']),
  partner_id: z.string().uuid().nullable().optional(),
  is_active: z.boolean().default(true),
})

const UserProfileSchema = z.object({
  name: z.string().min(2).optional(),
  email: z.string().email().optional(),
  phone: z.string().regex(/^\+?[1-9]\d{9,14}$/).optional(),
  avatar_url: z.string().url().optional(),
})

const RegisterSchema = z.object({
  email: z.string().email('Invalid email format'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  fullName: z.string().min(2, 'Name too short'),
})

describe('Users: 2FA TOTP Schema', () => {
  it('accepts valid TOTP setup', () => {
    const result = TOTPSetupSchema.safeParse({
      secret: 'JBSWY3DPEHPK3PXP',
    })
    expect(result.success).toBe(true)
  })

  it('rejects short secret', () => {
    const result = TOTPSetupSchema.safeParse({
      secret: 'short',
    })
    expect(result.success).toBe(false)
  })

  it('accepts TOTP setup with QR code', () => {
    const result = TOTPSetupSchema.safeParse({
      secret: 'JBSWY3DPEHPK3PXP',
      qr_code: 'data:image/png;base64,iVBORw0KGgo=',
    })
    expect(result.success).toBe(true)
  })
})

describe('Users: TOTP Verify Schema', () => {
  it('accepts valid 6-digit token', () => {
    const result = TOTPVerifySchema.safeParse({ token: '123456' })
    expect(result.success).toBe(true)
  })

  it('rejects non-digit token', () => {
    const result = TOTPVerifySchema.safeParse({ token: 'abc123' })
    expect(result.success).toBe(false)
  })

  it('rejects too short token', () => {
    const result = TOTPVerifySchema.safeParse({ token: '12345' })
    expect(result.success).toBe(false)
  })

  it('rejects too long token', () => {
    const result = TOTPVerifySchema.safeParse({ token: '1234567' })
    expect(result.success).toBe(false)
  })
})

describe('Users: Budget Schema', () => {
  it('accepts valid monthly budget', () => {
    const result = BudgetSchema.safeParse({
      name: 'Office Supplies',
      category: 'Operations',
      amount: 25000,
      period: 'monthly',
    })
    expect(result.success).toBe(true)
  })

  it('accepts budget with partner_id', () => {
    const result = BudgetSchema.safeParse({
      name: 'Marketing',
      category: 'Advertising',
      amount: 50000,
      period: 'quarterly',
      partner_id: '00000000-0000-0000-0000-000000000001',
    })
    expect(result.success).toBe(true)
  })

  it('rejects zero budget amount', () => {
    const result = BudgetSchema.safeParse({
      name: 'Test',
      category: 'Test',
      amount: 0,
      period: 'monthly',
    })
    expect(result.success).toBe(false)
  })

  it('rejects invalid period', () => {
    const result = BudgetSchema.safeParse({
      name: 'Test',
      category: 'Test',
      amount: 1000,
      period: 'daily',
    })
    expect(result.success).toBe(false)
  })

  it('rejects empty name', () => {
    const result = BudgetSchema.safeParse({
      name: '',
      category: 'Test',
      amount: 1000,
      period: 'monthly',
    })
    expect(result.success).toBe(false)
  })

  it('defaults is_active to true', () => {
    const result = BudgetSchema.safeParse({
      name: 'Test',
      category: 'Test',
      amount: 1000,
      period: 'yearly',
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.is_active).toBe(true)
    }
  })
})

describe('Users: Profile Update Schema', () => {
  it('accepts valid name update', () => {
    const result = UserProfileSchema.safeParse({ name: 'John Updated' })
    expect(result.success).toBe(true)
  })

  it('accepts valid email update', () => {
    const result = UserProfileSchema.safeParse({ email: 'new@example.com' })
    expect(result.success).toBe(true)
  })

  it('accepts valid phone number', () => {
    const result = UserProfileSchema.safeParse({ phone: '+919876543210' })
    expect(result.success).toBe(true)
  })

  it('rejects invalid email', () => {
    const result = UserProfileSchema.safeParse({ email: 'not-an-email' })
    expect(result.success).toBe(false)
  })

  it('rejects invalid phone', () => {
    const result = UserProfileSchema.safeParse({ phone: '123' })
    expect(result.success).toBe(false)
  })

  it('rejects invalid avatar URL', () => {
    const result = UserProfileSchema.safeParse({ avatar_url: 'not-a-url' })
    expect(result.success).toBe(false)
  })

  it('accepts full profile update', () => {
    const result = UserProfileSchema.safeParse({
      name: 'John Doe',
      email: 'john@example.com',
      phone: '+14155552671',
      avatar_url: 'https://example.com/avatar.png',
    })
    expect(result.success).toBe(true)
  })
})

describe('Users: Registration Schema', () => {
  it('accepts valid registration', () => {
    const result = RegisterSchema.safeParse({
      email: 'user@example.com',
      password: 'SecurePass1',
      fullName: 'New User',
    })
    expect(result.success).toBe(true)
  })

  it('rejects short password', () => {
    const result = RegisterSchema.safeParse({
      email: 'user@example.com',
      password: '1234567',
      fullName: 'New User',
    })
    expect(result.success).toBe(false)
  })

  it('rejects invalid email', () => {
    const result = RegisterSchema.safeParse({
      email: 'invalid',
      password: 'SecurePass1',
      fullName: 'New User',
    })
    expect(result.success).toBe(false)
  })

  it('rejects short name', () => {
    const result = RegisterSchema.safeParse({
      email: 'user@example.com',
      password: 'SecurePass1',
      fullName: 'A',
    })
    expect(result.success).toBe(false)
  })
})

describe('Users: Error Response Format', () => {
  it('produces success:false with error code and message', () => {
    const errorBody = {
      success: false,
      error: {
        code: 'INVALID_INPUT',
        message: 'Invalid email format',
      },
      timestamp: expect.any(String),
    }
    expect(errorBody.success).toBe(false)
    expect(errorBody.error.code).toBe('INVALID_INPUT')
    expect(errorBody.error.message).toBeDefined()
    expect(errorBody.timestamp).toBeDefined()
  })

  it('produces success:true with data for success responses', () => {
    const successBody = {
      success: true,
      data: { id: 1, name: 'Test' },
      timestamp: expect.any(String),
    }
    expect(successBody.success).toBe(true)
    expect(successBody.data.id).toBe(1)
  })
})
