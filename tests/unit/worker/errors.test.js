import { describe, it, expect } from '@jest/globals'

const ERROR_CODES = {
  MEMBERSHIP_NOT_FOUND: { status: 403, message: 'Access denied' },
  MEMBER_INACTIVE: { status: 403, message: 'Membership is inactive' },
  ORG_NOT_FOUND: { status: 404, message: 'Organization not found' },
  ORG_SUSPENDED: { status: 403, message: 'Organization is suspended' },
  INSUFFICIENT_PERMISSION: { status: 403, message: 'Insufficient permissions' },
  RATE_LIMITED: { status: 429, message: 'Too many requests' },
  INVALID_INPUT: { status: 400, message: 'Invalid input' },
  NOT_FOUND: { status: 404, message: 'Resource not found' },
  INTERNAL_ERROR: { status: 500, message: 'Internal server error' },
  VALIDATION_FAILED: { status: 400, message: 'Validation failed' },
}

function errorResponse(code, details = {}) {
  const def = ERROR_CODES[code] || ERROR_CODES.INTERNAL_ERROR
  return {
    error: details.message || def.message,
    code,
    status: details.status || def.status,
  }
}

describe('Error Response Utility', () => {
  it('returns correct error for known codes', () => {
    const result = errorResponse('RATE_LIMITED')
    expect(result.status).toBe(429)
    expect(result.error).toBe('Too many requests')
  })

  it('returns INTERNAL_ERROR for unknown codes', () => {
    const result = errorResponse('UNKNOWN_CODE')
    expect(result.status).toBe(500)
    expect(result.error).toBe('Internal server error')
  })

  it('allows overriding error message', () => {
    const result = errorResponse('INVALID_INPUT', { message: 'Custom message' })
    expect(result.error).toBe('Custom message')
  })

  it('allows overriding status code', () => {
    const result = errorResponse('NOT_FOUND', { status: 410 })
    expect(result.status).toBe(410)
  })

  it('returns 403 for membership issues', () => {
    const result = errorResponse('MEMBERSHIP_NOT_FOUND')
    expect(result.status).toBe(403)
  })
})
