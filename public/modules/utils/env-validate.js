import { z } from 'zod'

const EnvSchema = z.object({
  SUPABASE_URL: z.string().url('Must be a valid Supabase URL'),
  SUPABASE_ANON_KEY: z.string().min(1, 'SUPABASE_ANON_KEY is required'),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_SCHEMA: z.string().default('chitragupta'),
  JWT_SECRET: z.string().min(1, 'JWT_SECRET is required — set via wrangler secret put'),
  ENVIRONMENT: z.enum(['development', 'staging', 'production']).default('development'),
  ALLOWED_ORIGINS: z.string().optional(),
})

export function validateEnv(env) {
  const result = EnvSchema.safeParse(env)
  if (!result.success) {
    const missing = result.error.errors.map(e => `${e.path.join('.')}: ${e.message}`)
    throw new Error(`Environment validation failed:\n${missing.join('\n')}`)
  }
  return result.data
}
