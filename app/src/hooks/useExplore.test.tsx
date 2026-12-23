import { describe, it, expect, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'

const apiJson = vi.fn()
vi.mock('@/lib/api-client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/api-client')>()
  return { ...mod, apiJson: (...args: unknown[]) => apiJson(...args) }
})

import { useFollowProgram } from './useExplore'
import { qk } from '@/lib/query-keys'

describe('useFollowProgram', () => {
  it('reads my programs again: the new copy is what tells the page that I follow the public one', async () => {
    const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    qc.setQueryData(qk.programs('o1', {}), [])
    qc.setQueryData(qk.myAssignments('o1', '2026-12-23'), [])
    apiJson.mockResolvedValue({ org_id: 'o1', program_id: 'copy', assignment_id: 'a1', paused_assignments: [] })
    const { result } = renderHook(() => useFollowProgram(), { wrapper })
    await act(async () => { await result.current.mutateAsync('x1') })
    await waitFor(() => expect(qc.getQueryState(qk.programs('o1', {}))?.isInvalidated).toBe(true))
    expect(qc.getQueryState(qk.myAssignments('o1', '2026-12-23'))?.isInvalidated).toBe(true)
  })

  it('is pending until the lists are here again: "Följ" never stands there once more in between', async () => {
    const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    let answer: (list: unknown[]) => void = () => {}
    let asked = 0
    const list = () => (++asked === 1 ? Promise.resolve([]) : new Promise<unknown[]>((resolve) => { answer = resolve }))
    apiJson.mockResolvedValue({ org_id: 'o1', program_id: 'copy', assignment_id: 'a1' })
    const { result } = renderHook(() => ({ follow: useFollowProgram(), mine: useQuery({ queryKey: qk.myAssignments('o1', '2026-12-23'), queryFn: list }) }), { wrapper })
    await waitFor(() => expect(result.current.mine.data).toEqual([]))
    act(() => result.current.follow.mutate('x1'))
    await waitFor(() => expect(asked).toBe(2))
    expect(result.current.follow.isPending).toBe(true)
    await act(async () => answer([{ id: 'a1' }]))
    await waitFor(() => expect(result.current.follow.isPending).toBe(false))
    expect(result.current.mine.data).toEqual([{ id: 'a1' }])
  })
})
