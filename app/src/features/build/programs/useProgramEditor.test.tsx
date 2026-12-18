import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ReactNode } from 'react'
import i18n from '../../../locales'
import type { Program, ProgramDay, ProgramDayInput } from '@/hooks/usePrograms'
import type { WorkoutSummary } from '@/hooks/useWorkouts'
import { newWorkoutDraft } from '@/lib/program-days'

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Mitt' }, role: 'owner' }) }))

const { putDays, patch, idle } = vi.hoisted(() => ({
  putDays: vi.fn<(days: ProgramDayInput[]) => Promise<Program>>(),
  patch: vi.fn<(input: unknown) => Promise<unknown>>(),
  idle: () => ({ mutateAsync: () => Promise.resolve(), isPending: false }),
}))
vi.mock('@/hooks/usePrograms', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/usePrograms')>()
  return {
    ...mod,
    usePrograms: () => ({ data: [] }),
    useUpdateProgram: () => ({ mutateAsync: patch, isPending: false }),
    useReplaceProgramDays: () => ({ mutateAsync: putDays, isPending: false }),
    useDeleteProgram: idle,
    useDuplicateProgram: idle,
    useUploadProgramCover: idle,
    useRemoveProgramCover: idle,
  }
})

import { useProgramEditor } from './useProgramEditor'

const day = (id: string, week: number, weekday: number): ProgramDay => ({
  id, workout_id: 'w1', sequence_index: null, week_number: week, weekday, slot: 1, label: null, notes: null, is_optional: false,
  workout: { id: 'w1', name: 'Pass A', est_duration_min: 45, exercise_count: 3, deleted: false, cover_url: null },
})
const program: Program = {
  id: 'p1', org_id: 'o1', slug: 'p', name: 'Höstkraft', description: null, category: null, schedule_mode: 'weekly', length_weeks: 2,
  is_template: false, visibility: 'private', cover: null, cover_url: null, days: [day('d1', 1, 1)], created_by: null, created_at: '', updated_at: '',
}
const summary: WorkoutSummary = { id: 'w2', org_id: 'o1', slug: 'b', name: 'Pass B', description: null, est_duration_min: null, tags: [], exercise_count: 1, cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '' }

/** The server answers a days PUT with the days it stored: the sent ones, new ones with a fresh id. */
function serverAnswer(days: ProgramDayInput[]): Program {
  let n = 8
  return { ...program, days: days.map((d) => ({ ...day(d.id ?? `d${++n}`, d.week_number ?? 1, d.weekday ?? 1), workout_id: d.workout_id })) }
}

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>

describe('useProgramEditor', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    putDays.mockReset()
    putDays.mockImplementation(async (days) => serverAnswer(days))
    patch.mockReset()
    patch.mockResolvedValue(program)
  })

  it('a new day keeps its local key when its save adopts the server id, and the next save sends that id (no second insert)', async () => {
    const { result } = renderHook(() => useProgramEditor(program), { wrapper })
    const added = { ...newWorkoutDraft(summary, { week_number: 1, weekday: 3 }), key: 'new-1' }
    await act(async () => { result.current.onDrafts([...result.current.drafts, added], { structural: true }) })
    expect(putDays).toHaveBeenCalledTimes(1)
    expect(putDays.mock.calls[0]![0].map((d) => d.id)).toEqual(['d1', undefined])
    expect(result.current.drafts.map((d) => [d.key, d.id])).toEqual([['d1', 'd1'], ['new-1', 'd9']])

    const edited = result.current.drafts.map((d) => (d.key === 'new-1' ? { ...d, notes: 'Lugnt.' } : d))
    await act(async () => { result.current.onDrafts(edited, { structural: true }) })
    expect(putDays).toHaveBeenCalledTimes(2)
    expect(putDays.mock.calls[1]![0].map((d) => d.id)).toEqual(['d1', 'd9'])
  })

  it('a new week is PATCHed before the days that plan into it are PUT', async () => {
    const order: string[] = []
    patch.mockImplementation(async (input) => { order.push(`patch:${JSON.stringify((input as { length_weeks?: number }).length_weeks)}`); return program })
    putDays.mockImplementation(async (days) => { order.push(`put:${days.length}`); return serverAnswer(days) })
    const { result } = renderHook(() => useProgramEditor(program), { wrapper })
    await act(async () => {
      result.current.onLengthWeeks(3)
      result.current.onDrafts([...result.current.drafts, newWorkoutDraft(summary, { week_number: 3, weekday: 1 })], { structural: true })
    })
    expect(order).toEqual(['patch:3', 'put:2'])
    expect(result.current.lengthWeeks).toBe(3)
  })

  it('typing schedules (no save at once); publishing is its own call', async () => {
    vi.useFakeTimers()
    try {
      const { result } = renderHook(() => useProgramEditor(program), { wrapper })
      act(() => { result.current.onDrafts(result.current.drafts.map((d) => ({ ...d, notes: 'x' }))) })
      expect(putDays).not.toHaveBeenCalled()
      await act(async () => { await vi.advanceTimersByTimeAsync(2100) })
      expect(putDays).toHaveBeenCalledTimes(1)
      let ok = false
      await act(async () => { ok = await result.current.onShare('public') })
      expect(ok).toBe(true)
      expect(patch).toHaveBeenLastCalledWith({ visibility: 'public' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('typing during an in-flight save never makes a new day adopt another day\'s server id', async () => {
    const two: Program = { ...program, days: [day('d1', 1, 1), day('dC', 1, 5)] }
    let release!: () => void
    putDays.mockImplementationOnce((days) => new Promise((res) => { release = () => res(serverAnswer(days)) }))
    const { result } = renderHook(() => useProgramEditor(two), { wrapper })
    const X = { ...newWorkoutDraft(summary, { week_number: 1, weekday: 2 }), key: 'kX' }
    const Y = { ...newWorkoutDraft(summary, { week_number: 1, weekday: 3 }), key: 'kY' }
    act(() => { const d = result.current.drafts; result.current.onDrafts([d[0]!, X, d[1]!], { structural: true }) })
    act(() => { const d = result.current.drafts; result.current.onDrafts([d[0]!, d[1]!, Y, d[2]!], { structural: true }) })
    act(() => { result.current.onDrafts(result.current.drafts.map((d) => (d.key === 'kY' ? { ...d, notes: 'x' } : d))) })
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); release(); await new Promise((r) => setTimeout(r, 10)) })
    expect(result.current.drafts.find((d) => d.key === 'kX')!.id).toBe('d9')
    const ids = putDays.mock.calls.at(-1)![0].map((d) => d.id)
    expect(ids).toEqual(['d1', 'd9', undefined, 'dC'])
  })
})
