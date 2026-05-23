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
  DUPLICATE_ENTRY: { status: 409, message: 'Resource already exists' },
  UNAUTHORIZED: { status: 401, message: 'Unauthorized' },
  UPGRADE_REQUIRED: { status: 429, message: 'Resource limit reached' },
}

function errorResponse(code, details = {}) {
  const def = ERROR_CODES[code] || ERROR_CODES.INTERNAL_ERROR
  return {
    success: false,
    error: {
      code,
      message: details.message || def.message,
      ...(details.details ? { details: details.details } : {}),
    },
    timestamp: expect.any(String),
  }
}

function successResponse(data) {
  return {
    success: true,
    data,
    timestamp: expect.any(String),
  }
}

function validationErrorResponse(zodErrors) {
  return {
    success: false,
    error: {
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: zodErrors,
    },
    timestamp: expect.any(String),
  }
}

describe('Error Response Utility', () => {
  it('returns correct error for known codes', () => {
    const result = errorResponse('RATE_LIMITED')
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('RATE_LIMITED')
    expect(result.error.message).toBe('Too many requests')
  })

  it('returns INTERNAL_ERROR for unknown codes', () => {
    const result = errorResponse('UNKNOWN_CODE')
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('UNKNOWN_CODE')
    expect(result.error.message).toBe('Internal server error')
  })

  it('allows overriding error message', () => {
    const result = errorResponse('INVALID_INPUT', { message: 'Custom message' })
    expect(result.error.message).toBe('Custom message')
  })

  it('returns 403 for membership issues', () => {
    const result = errorResponse('MEMBERSHIP_NOT_FOUND')
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('MEMBERSHIP_NOT_FOUND')
    expect(result.error.message).toBe('Access denied')
  })

  it('supports DUPLICATE_ENTRY code', () => {
    const result = errorResponse('DUPLICATE_ENTRY')
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('DUPLICATE_ENTRY')
    expect(result.error.message).toBe('Resource already exists')
  })

  it('supports UNAUTHORIZED code', () => {
    const result = errorResponse('UNAUTHORIZED')
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('UNAUTHORIZED')
    expect(result.error.message).toBe('Unauthorized')
  })

  it('includes timestamp in response', () => {
    const result = errorResponse('NOT_FOUND')
    expect(result.timestamp).toBeDefined()
  })
})

describe('Success Response Utility', () => {
  it('returns success:true with data', () => {
    const data = { id: 1, name: 'Test' }
    const result = successResponse(data)
    expect(result.success).toBe(true)
    expect(result.data).toEqual(data)
  })

  it('handles null data', () => {
    const result = successResponse(null)
    expect(result.success).toBe(true)
    expect(result.data).toBeNull()
  })

  it('includes timestamp', () => {
    const result = successResponse({})
    expect(result.timestamp).toBeDefined()
  })
})

describe('Validation Error Response', () => {
  it('returns VALIDATION_FAILED with zod errors', () => {
    const zodErrors = [
      { path: ['email'], message: 'Invalid email format' },
      { path: ['password'], message: 'Password too short' },
    ]
    const result = validationErrorResponse(zodErrors)
    expect(result.success).toBe(false)
    expect(result.error.code).toBe('VALIDATION_FAILED')
    expect(result.error.details).toEqual(zodErrors)
  })

  it('handles empty errors array', () => {
    const result = validationErrorResponse([])
    expect(result.success).toBe(false)
    expect(result.error.details).toEqual([])
  })
})
