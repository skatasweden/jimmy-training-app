import { describe, it, expect, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

const apiJson = vi.fn()
vi.mock('@/lib/api-client', async (importOriginal) => ({ ...(await importOriginal<object>()), apiJson: (...args: unknown[]) => apiJson(...args) }))

import { useMySessionHistory } from '@/hooks/useSessions'

/** Historik reads every session, 100 at a time (bug 56: it stopped at the latest 100). */
describe('useMySessionHistory', () => {
  it('asks for the next 100 while a full page came back, and stops after a shorter one', async () => {
    const all = Array.from({ length: 130 }, (_, i) => ({ id: `s${i}` }))
    apiJson.mockImplementation(async (url: string) => {
      const q = new URL(url, 'http://x').searchParams
      const offset = Number(q.get('offset') ?? 0)
      return all.slice(offset, offset + Number(q.get('limit')))
    })
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useMySessionHistory('o1'), { wrapper })
    await waitFor(() => expect(result.current.data?.pages.flat()).toHaveLength(100))
    expect(apiJson).toHaveBeenLastCalledWith('/api/sessions/o1/mine?limit=100')
    expect(result.current.hasNextPage).toBe(true)
    await act(async () => { await result.current.fetchNextPage() })
    await waitFor(() => expect(result.current.data?.pages.flat()).toHaveLength(130))
    expect(apiJson).toHaveBeenLastCalledWith('/api/sessions/o1/mine?limit=100&offset=100')
    expect(result.current.hasNextPage).toBe(false)
  })
})
