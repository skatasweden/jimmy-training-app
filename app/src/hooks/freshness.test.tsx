import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

const apiJson = vi.fn()
const uploadWithProgress = vi.fn()
vi.mock('@/lib/api-client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/api-client')>()
  return { ...mod, apiJson: (...args: unknown[]) => apiJson(...args), uploadWithProgress: (...args: unknown[]) => uploadWithProgress(...args) }
})

import { qk } from '@/lib/query-keys'
import { useAbandonSession, useAddSessionMedia, useCompleteSession, useCorrectSession, useEndSession, useRemoveSessionMedia, useUpdatePost } from './useSessions'
import { useUpdateProfile } from './useProfile'

/**
 * What you do yourself shows at once wherever it is shown — above all in Flöde and on your
 * profile, whose cards are built from your sessions and your name. Every write that changes a post
 * (a session finished, paused, corrected; its photos; its description) or a card (your name, your
 * bio) marks those lists as out of date, so the next look at them asks the server again.
 */
describe('your own writes reach the feed and the profiles', () => {
  let qc: QueryClient
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  const session = { id: 's1', status: 'completed', post: null, media: [] }

  beforeEach(() => {
    qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
    apiJson.mockReset()
    uploadWithProgress.mockReset()
    apiJson.mockResolvedValue(session)
    uploadWithProgress.mockResolvedValue({ id: 'm1', kind: 'image' })
    qc.setQueryData(qk.feed(), { pages: [{ posts: [], next_cursor: null }], pageParams: [''] })
    qc.setQueryData(qk.personPosts('u1'), { pages: [{ posts: [], next_cursor: null }], pageParams: [''] })
    qc.setQueryData(qk.person('u1'), { person: { id: 'u1' } })
  })

  const stale = (key: readonly unknown[]) => qc.getQueryState(key)?.isInvalidated === true

  /** Each write as the page uses it: the hook, and what the page sends. */
  const writes: Array<[string, () => { mutateAsync: (v: never) => Promise<unknown> }, unknown]> = [
    ['finishing a session (its post is shared)', () => useCompleteSession('o1', 's1'), {}],
    ['pausing a session', () => useAbandonSession('o1'), 's1'],
    ['ending a session from the switch dialog', () => useEndSession('o1'), { sessionId: 's1', how: 'finish' }],
    ['correcting a session (its post shows the corrected numbers)', () => useCorrectSession('o1'), 's1'],
    ['adding a photo to a session', () => useAddSessionMedia('o1', 's1'), { kind: 'image', file: new Blob(['x']) }],
    ['removing a photo from a session', () => useRemoveSessionMedia('o1', 's1'), 'm1'],
    ['changing the description of a session post', () => useUpdatePost('o1', 's1'), 'Tungt idag'],
  ]

  it.each(writes)('%s → the feed and every profile\'s posts are out of date', async (_name, hook, input) => {
    const { result } = renderHook(hook, { wrapper })
    await act(async () => { await (result.current.mutateAsync as (v: unknown) => Promise<unknown>)(input) })
    await waitFor(() => expect(stale(qk.feed())).toBe(true))
    expect(stale(qk.personPosts('u1'))).toBe(true)
  })

  it('changing your name or bio → the feed cards and the profiles show the new one', async () => {
    apiJson.mockResolvedValue({ id: 'u1', display_name: 'Erik W', bio: 'Skidor' })
    const { result } = renderHook(() => useUpdateProfile(), { wrapper })
    await act(async () => { await result.current.mutateAsync({ display_name: 'Erik W' }) })
    await waitFor(() => expect(stale(qk.feed())).toBe(true))
    expect(stale(qk.person('u1'))).toBe(true)
  })
})
