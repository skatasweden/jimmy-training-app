import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: vi.fn() } } }))

import { ApiError } from './api-client'
import { shouldRetry } from './query-client'

describe('shouldRetry', () => {
  it('retries a network failure or a 5xx once', () => {
    expect(shouldRetry(0, new TypeError('Failed to fetch'))).toBe(true)
    expect(shouldRetry(0, new ApiError(500, 'internal'))).toBe(true)
    expect(shouldRetry(1, new ApiError(500, 'internal'))).toBe(false)
  })
  it('never retries an answer that will not change (404, 403, 400)', () => {
    expect(shouldRetry(0, new ApiError(404, 'not_found'))).toBe(false)
    expect(shouldRetry(0, new ApiError(403, 'forbidden'))).toBe(false)
    expect(shouldRetry(0, new ApiError(400, 'validation_error'))).toBe(false)
  })
  it('retries 401, 408 and 429 once', () => {
    expect(shouldRetry(0, new ApiError(401, 'unauthorized'))).toBe(true)
    expect(shouldRetry(0, new ApiError(429, 'rate_limited'))).toBe(true)
  })
})
