import { z } from 'zod'

/**
 * Standardized environment variable schema for chitragupta.
 * 
 * Active vars (all genuinely used in source code):
 *   SUPABASE_URL                    - Supabase project endpoint
 *   SUPABASE_ANON_KEY               - Anonymous key for client operations
 *   SUPABASE_SERVICE_ROLE_KEY       - Admin key for server ops (bypasses RLS)
 *   SUPABASE_SCHEMA                 - Database schema (default: 'public')
 *   JWT_SECRET                      - Optional JWT secret (not used in runtime, kept for compatibility)
 *   ENVIRONMENT                     - 'development' | 'staging' | 'production'
 *   ALLOWED_ORIGINS                 - Comma-separated list of allowed origins
 *   RESEND_API_KEY                  - Transactional email (Resend). No-op when missing.
 *   ADMIN_EMAILS                    - Comma-separated list of admin email addresses
 *   CRON_SECRET                     - Secret for cron webhook validation (X-Cron-Secret header)
 *   ORADB_URL                       - Better-Auth/oradb fallback URL
 * 
 * Browser-exposed (NEXT_PUBLIC_ prefixed, same values as above):
 *   NEXT_PUBLIC_APP_NAME
 *   NEXT_PUBLIC_CHITRAGUPTA_API_URL
 *   NEXT_PUBLIC_SUPABASE_URL
 *   NEXT_PUBLIC_SUPABASE_ANON_KEY
 */
const EnvSchema = z.object({
  SUPABASE_URL: z.string().url('Must be a valid Supabase URL'),
  SUPABASE_ANON_KEY: z.string().min(1, 'SUPABASE_ANON_KEY is required'),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_SCHEMA: z.string().default('chitragupta'),
  JWT_SECRET: z.string().optional(),
  ENVIRONMENT: z.enum(['development', 'staging', 'production']).default('production'),
  ALLOWED_ORIGINS: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  ADMIN_EMAILS: z.string().optional(),
  CRON_SECRET: z.string().optional(),
  ORADB_URL: z.string().optional(),

  // Browser-exposed vars — must have same values as non-prefixed counterparts
  NEXT_PUBLIC_APP_NAME: z.string().default('chitragupta'),
  NEXT_PUBLIC_CHITRAGUPTA_API_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1, 'NEXT_PUBLIC_SUPABASE_ANON_KEY is required'),
})

export function validateEnv(env) {
  const result = EnvSchema.safeParse(env)
  if (!result.success) {
    const missing = result.error.issues.map(e => `${e.path.join('.')}: ${e.message}`)
    throw new Error(`Environment validation failed:\n${missing.join('\n')}`)
  }
  return result.data
}

export function getEnv() {
  return validateEnv(process.env)
}