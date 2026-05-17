import { describe, it, expect } from 'vitest'

interface ApiResponse<T> {
  success: boolean
  data?: T
  error?: { code: string; message: string }
  timestamp: string
}

interface PaginatedResponse<T> extends ApiResponse<T[]> {
  pagination: {
    page: number
    limit: number
    total: number
    hasNext: boolean
  }
}

describe('API Response Format', () => {
  it('success response has correct shape', () => {
    const response: ApiResponse<{ id: string }> = {
      success: true,
      data: { id: '123' },
      timestamp: new Date().toISOString(),
    }
    expect(response.success).toBe(true)
    expect(response.data?.id).toBe('123')
    expect(response.timestamp).toBeDefined()
  })

  it('error response has correct shape', () => {
    const response: ApiResponse<null> = {
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Invalid input' },
      timestamp: new Date().toISOString(),
    }
    expect(response.success).toBe(false)
    expect(response.error?.code).toBe('VALIDATION_ERROR')
    expect(response.error?.message).toBe('Invalid input')
  })

  it('paginated response has correct shape', () => {
    const response: PaginatedResponse<string> = {
      success: true,
      data: ['a', 'b', 'c'],
      pagination: { page: 1, limit: 20, total: 50, hasNext: true },
      timestamp: new Date().toISOString(),
    }
    expect(response.pagination.page).toBe(1)
    expect(response.pagination.hasNext).toBe(true)
    expect(response.data).toHaveLength(3)
  })
})

describe('Utility Functions', () => {
  it('formats currency correctly', () => {
    const formatCurrency = (amount: number): string => {
      return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
      }).format(amount)
    }
    expect(formatCurrency(5000)).toContain('5,000')
    expect(formatCurrency(0)).toContain('0')
  })

  it('formats dates correctly', () => {
    const formatDate = (dateStr: string): string => {
      const d = new Date(dateStr)
      return d.toLocaleDateString('en-IN', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    }
    const result = formatDate('2025-05-17')
    expect(result).toContain('May')
    expect(result).toContain('2025')
  })
})
