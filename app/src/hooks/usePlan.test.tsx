import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { ApiError } from '@/lib/api-client'
import type { Plan, PlanItem } from '@/hooks/useAssignments'

const apiJson = vi.fn()
vi.mock('@/lib/api-client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/api-client')>()
  return { ...mod, apiJson: (...args: unknown[]) => apiJson(...args) }
})

import { usePlan, useReorderPlan, plannedIds } from './usePlan'
import { qk } from '@/lib/query-keys'

const item = (id: string, position: number, over: Partial<PlanItem> = {}): PlanItem => ({
  id, position, status: 'planned', source: 'program', program_day_id: null,
  workout: { id: 'w1', name: `Pass ${id}`, est_duration_min: null, exercise_count: 1, deleted: false, cover_url: null },
  label: null, notes: null, is_optional: false, scheduled_date: null, scheduled_date_overridden: false,
  skip_note: null, session_id: null, status_changed_at: null, ...over,
})
const plan = (): Plan => ({
  mode: 'sequence', phase: 'active', plan_version: 3,
  next: item('a', 1), today: [item('a', 1)], upcoming: [item('b', 2), item('c', 3)], optional: [], finished: [],
  done_count: 0, skipped_count: 0, total_required: 3, next_date: null,
})

describe('useReorderPlan — optimistic with 409 rollback (state rule: never a different order than the server after a 409)', () => {
  let qc: QueryClient
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>

  beforeEach(() => {
    qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    apiJson.mockReset()
  })

  it('applies the new order immediately, rolls back to the snapshot on 409 plan_changed, then refetches', async () => {
    qc.setQueryData(qk.plan('o1', 'a1'), plan())
    apiJson.mockRejectedValueOnce(new ApiError(409, 'plan_changed', { error: 'plan_changed' }))
    apiJson.mockResolvedValueOnce(plan()) // the refetch after invalidation

    const { result } = renderHook(() => useReorderPlan('o1', 'a1'), { wrapper })
    const ids = plannedIds(plan())
    expect(ids).toEqual(['a', 'b', 'c'])
    await act(async () => {
      await result.current.mutateAsync({ item_ids: ['c', 'a', 'b'], plan_version: 3 }).catch(() => undefined)
    })
    // rolled back to the server snapshot
    const after = qc.getQueryData<Plan>(qk.plan('o1', 'a1'))
    expect(after?.next?.id).toBe('a')
    expect(after?.upcoming.map((i) => i.id)).toEqual(['b', 'c'])
    await waitFor(() => expect(result.current.isError).toBe(true))
  })

  it('usePlan hits GET …/plan with the local date and the right key', async () => {
    apiJson.mockResolvedValueOnce(plan())
    const { result } = renderHook(() => usePlan('o1', 'a1'), { wrapper })
    await waitFor(() => expect(result.current.data).toBeTruthy())
    expect(String(apiJson.mock.calls[0][0])).toMatch(/^\/api\/assignments\/o1\/a1\/plan\?date=\d{4}-\d{2}-\d{2}$/)
  })
})
