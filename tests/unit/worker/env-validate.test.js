import { describe, it, expect } from '@jest/globals'

const { z } = await import('zod')

const EnvSchema = z.object({
  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_SCHEMA: z.string().default('chitragupta'),
  JWT_SECRET: z.string().optional(),
  ENVIRONMENT: z.enum(['development', 'staging', 'production']).default('development'),
  ALLOWED_ORIGINS: z.string().optional(),
})

function validateEnv(env) {
  const result = EnvSchema.safeParse(env)
  if (!result.success) {
    const missing = result.error.errors.map(e => `${e.path.join('.')}: ${e.message}`)
    throw new Error(`Environment validation failed:\n${missing.join('\n')}`)
  }
  return result.data
}

describe('Environment Validation', () => {
  it('accepts valid environment', () => {
    const env = {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_ANON_KEY: 'anon-key-123',
      ENVIRONMENT: 'production',
    }
    const result = validateEnv(env)
    expect(result.SUPABASE_URL).toBe('https://example.supabase.co')
    expect(result.SUPABASE_SCHEMA).toBe('chitragupta')
  })

  it('rejects missing SUPABASE_URL', () => {
    expect(() => validateEnv({ SUPABASE_ANON_KEY: 'key' })).toThrow('Environment validation failed')
  })

  it('rejects invalid SUPABASE_URL', () => {
    expect(() => validateEnv({ SUPABASE_URL: 'not-a-url', SUPABASE_ANON_KEY: 'key' })).toThrow('Environment validation failed')
  })

  it('rejects empty SUPABASE_ANON_KEY', () => {
    expect(() => validateEnv({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: '' })).toThrow('Environment validation failed')
  })

  it('applies defaults for optional fields', () => {
    const env = {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_ANON_KEY: 'key-123',
    }
    const result = validateEnv(env)
    expect(result.ENVIRONMENT).toBe('development')
    expect(result.SUPABASE_SCHEMA).toBe('chitragupta')
  })

  it('accepts all optional fields', () => {
    const env = {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_ANON_KEY: 'key-123',
      SUPABASE_SERVICE_ROLE_KEY: 'svc-role-key',
      JWT_SECRET: 'jwt-secret',
      ENVIRONMENT: 'staging',
      ALLOWED_ORIGINS: 'https://app.example.com',
    }
    const result = validateEnv(env)
    expect(result.SUPABASE_SERVICE_ROLE_KEY).toBe('svc-role-key')
    expect(result.JWT_SECRET).toBe('jwt-secret')
    expect(result.ALLOWED_ORIGINS).toBe('https://app.example.com')
  })
})
