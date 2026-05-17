import { getSupabaseAdmin } from './supabase.js'

export function captureException(error, context = {}) {
  const env = context.env
  if (!env?.SUPABASE_URL || !env?.SUPABASE_SERVICE_ROLE_KEY) return

  try {
    const db = getSupabaseAdmin(env)
    if (!db) return

    const payload = {
      message: error?.message || String(error),
      name: error?.name || 'Error',
      stack: error?.stack || null,
      url: context.url || null,
      method: context.method || null,
      org_id: context.orgId || null,
      user_id: context.userId || null,
      request_id: context.extra?.requestId || null,
      environment: env.ENVIRONMENT || 'development',
      metadata: {
        extra: context.extra || {},
        ...(context.orgId ? { organization_id: context.orgId } : {}),
        ...(context.userId ? { user_id: context.userId } : {}),
      },
    }

    db.from('error_logs').insert(payload).select('id').then(({ error }) => {
      if (error) console.error('[sentry] db insert failed:', error)
    }).catch((e) => console.error('[sentry] db error:', e))
  } catch (e) {
    console.error('[sentry] failed to capture exception:', e)
  }
}

export function sentryMiddleware(c) {
}
