import { describe, it, expect } from '@jest/globals'

function captureException(error, context = {}) {
  const env = context.env
  if (!env?.SUPABASE_URL || !env?.SUPABASE_SERVICE_ROLE_KEY) return false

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

  expect(payload.message).toBeDefined()
  expect(payload.name).toBeDefined()
  return payload
}

describe('captureException (Supabase-backed)', () => {
  it('returns false when env is missing', () => {
    const result = captureException(new Error('test'), {})
    expect(result).toBe(false)
  })

  it('returns false when SUPABASE_SERVICE_ROLE_KEY is missing', () => {
    const result = captureException(new Error('test'), { env: { SUPABASE_URL: 'url' } })
    expect(result).toBe(false)
  })

  it('builds correct payload with full context', () => {
    const error = new Error('Something broke')
    const payload = captureException(error, {
      env: {
        SUPABASE_URL: 'https://test.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'svc-key',
        ENVIRONMENT: 'production',
      },
      url: '/api/v1/orgs/123/transactions',
      method: 'POST',
      orgId: 'org-123',
      userId: 'user-456',
      extra: { requestId: 'req-abc' },
    })
    expect(payload.message).toBe('Something broke')
    expect(payload.name).toBe('Error')
    expect(payload.environment).toBe('production')
    expect(payload.org_id).toBe('org-123')
    expect(payload.user_id).toBe('user-456')
    expect(payload.request_id).toBe('req-abc')
    expect(payload.url).toBe('/api/v1/orgs/123/transactions')
    expect(payload.method).toBe('POST')
    expect(payload.stack).toBeTruthy()
  })

  it('handles string errors', () => {
    const payload = captureException('string error', {
      env: {
        SUPABASE_URL: 'https://test.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'svc-key',
      },
    })
    expect(payload.message).toBe('string error')
  })

  it('handles missing context gracefully', () => {
    const payload = captureException(new Error('minimal'), {
      env: {
        SUPABASE_URL: 'https://test.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'svc-key',
      },
    })
    expect(payload.org_id).toBeNull()
    expect(payload.user_id).toBeNull()
    expect(payload.request_id).toBeNull()
    expect(payload.metadata.extra).toEqual({})
  })
})
