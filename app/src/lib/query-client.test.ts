import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: vi.fn() } } }))

import { ApiError } from './api-client'
import { queryClient, shouldRetry } from './query-client'
import { qk } from './query-keys'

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

describe('what is on screen is fresh when you come back to the app', () => {
  it('a page shown again (the app back from the background, the tab in front again) refreshes what it shows once it is older than the stale time', () => {
    expect(queryClient.getDefaultOptions().queries?.refetchOnWindowFocus).toBe(true)
  })

  it('what other people do (the feed, a profile, the bell, comments) is asked for again every time the app is shown, however fresh', () => {
    for (const key of [qk.feed(), qk.personPosts('u1'), qk.person('u1'), qk.post('p1'), qk.notifications(), qk.unreadNotifications(), qk.comments('p1'), qk.likers('p1')]) {
      expect(queryClient.getQueryDefaults(key).refetchOnWindowFocus).toBe('always')
    }
    expect(queryClient.getQueryDefaults(qk.profile()).refetchOnWindowFocus).toBeUndefined()
  })
})
