import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession } } }))

import { ApiError, NetworkError, apiJson, authFetch } from './api-client'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** What `fetch` rejects with when the request never reached the server (Chrome: "Failed to fetch"). */
const networkFailure = () => Promise.reject(new TypeError('Failed to fetch'))

describe('api-client — network resilience', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.useFakeTimers()
    getSession.mockResolvedValue({ data: { session: { access_token: 'tok' } } })
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('authFetch adds the bearer token and passes a 2xx straight through', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }))
    const res = await authFetch('/api/health')
    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const headers = fetchMock.mock.calls[0][1].headers as Headers
    expect(headers.get('Authorization')).toBe('Bearer tok')
  })

  it('GET retries ONCE on a network TypeError and returns the second answer', async () => {
    fetchMock.mockImplementationOnce(networkFailure).mockResolvedValueOnce(json(200, { items: [] }))
    const p = apiJson<{ items: unknown[] }>('/api/exercises/org')
    await vi.runAllTimersAsync()
    await expect(p).resolves.toEqual({ items: [] })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('GET that fails twice throws NetworkError (not ApiError, not the raw TypeError)', async () => {
    fetchMock.mockImplementation(networkFailure)
    const p = apiJson('/api/exercises/org')
    const settled = p.catch((e: unknown) => e)
    await vi.runAllTimersAsync()
    const err = await settled
    expect(err).toBeInstanceOf(NetworkError)
    expect(err).not.toBeInstanceOf(ApiError)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('POST is NOT retried (not idempotent) — one attempt, then NetworkError', async () => {
    fetchMock.mockImplementation(networkFailure)
    const p = apiJson('/api/workouts/org', { method: 'POST', body: JSON.stringify({ name: 'Benpass' }) })
    const settled = p.catch((e: unknown) => e)
    await vi.runAllTimersAsync()
    await expect(settled).resolves.toBeInstanceOf(NetworkError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('PUT / PATCH / DELETE are not retried either', async () => {
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      fetchMock.mockReset().mockImplementation(networkFailure)
      const settled = authFetch('/api/x', { method }).catch((e: unknown) => e)
      await vi.runAllTimersAsync()
      await expect(settled).resolves.toBeInstanceOf(NetworkError)
      expect(fetchMock, method).toHaveBeenCalledTimes(1)
    }
  })

  it('a non-network rejection (e.g. AbortError) is rethrown untouched and never retried', async () => {
    const abort = new DOMException('The user aborted a request.', 'AbortError')
    fetchMock.mockRejectedValue(abort)
    const settled = authFetch('/api/exercises/org').catch((e: unknown) => e)
    await vi.runAllTimersAsync()
    await expect(settled).resolves.toBe(abort)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('a server error answer is still an ApiError with the fixed code (no retry on HTTP status)', async () => {
    fetchMock.mockResolvedValue(json(403, { error: 'forbidden' }))
    const settled = apiJson('/api/exercises/org').catch((e: unknown) => e)
    await vi.runAllTimersAsync()
    const err = (await settled) as ApiError
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(403)
    expect(err.code).toBe('forbidden')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
