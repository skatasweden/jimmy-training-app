import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ReactNode } from 'react'
import i18n from '../../../locales'
import type { Workout, WorkoutRowInput } from '@/hooks/useWorkouts'
import { starterDraft } from '@/lib/workout-rows'

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Mitt' }, role: 'owner' }) }))

const { putRows, idle } = vi.hoisted(() => ({
  putRows: vi.fn<(rows: WorkoutRowInput[]) => Promise<Workout>>(),
  idle: () => ({ mutateAsync: () => Promise.resolve(), isPending: false }),
}))
vi.mock('@/hooks/useWorkouts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useWorkouts')>()
  return {
    ...mod,
    useUpdateWorkout: idle,
    useReplaceWorkoutRows: () => ({ mutateAsync: putRows, isPending: false }),
    useDeleteWorkout: idle,
    useDuplicateWorkout: idle,
    useUploadWorkoutCover: idle,
    useRemoveWorkoutCover: idle,
  }
})

import { useWorkoutEditor } from './useWorkoutEditor'

const workout: Workout = {
  id: 'w1', org_id: 'o1', slug: 'w', name: 'Benpass', description: null, est_duration_min: null, tags: [], cover: null, cover_url: null,
  rows: [{ id: 'r1', position: 0, exercise_id: 'e1', superset_group: null, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }], rest_s: 90 }, exercise: { id: 'e1', name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat', deleted: false } }],
  coach: { steps: [], totals: { steps: 0, timed_steps: 0, work_s: 0, rest_s: 0, estimated_s: 0 }, warnings: [] },
  created_by: null, created_at: '', updated_at: '',
}

/** The server answers a rows PUT with the rows it stored: the sent ones, new ones with a fresh id. */
function serverAnswer(rows: WorkoutRowInput[]): Workout {
  let n = 8
  return { ...workout, rows: rows.map((r, position) => ({ id: r.id ?? `r${++n}`, position, exercise_id: r.exercise_id, superset_group: r.superset_group ?? null, prescription: r.prescription, exercise: null })) }
}

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>

describe('useWorkoutEditor', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    putRows.mockReset()
    putRows.mockImplementation(async (rows) => serverAnswer(rows))
  })

  it('a new row keeps its local key when its save adopts the server id, and the next save sends that id (no second insert)', async () => {
    const { result } = renderHook(() => useWorkoutEditor(workout), { wrapper })
    const added = { ...starterDraft({ id: 'e2', name: 'Rodd', load_type: 'weight' }), key: 'new-1' }
    await act(async () => { result.current.onDrafts([...result.current.drafts, added], { structural: true }) })
    expect(putRows).toHaveBeenCalledTimes(1)
    expect(putRows.mock.calls[0]![0].map((r) => r.id)).toEqual(['r1', undefined])
    expect(result.current.drafts.map((d) => [d.key, d.id])).toEqual([['r1', 'r1'], ['new-1', 'r9']])

    const edited = result.current.drafts.map((d) => (d.key === 'new-1' ? { ...d, notes: 'Lugnt.' } : d))
    await act(async () => { result.current.onDrafts(edited, { structural: true }) })
    expect(putRows).toHaveBeenCalledTimes(2)
    expect(putRows.mock.calls[1]![0].map((r) => r.id)).toEqual(['r1', 'r9'])
  })

  it('typing schedules (no save at once); a structural change saves at once', async () => {
    vi.useFakeTimers()
    try {
      const { result } = renderHook(() => useWorkoutEditor(workout), { wrapper })
      const typed = result.current.drafts.map((d) => ({ ...d, rest_s: '120' }))
      act(() => { result.current.onDrafts(typed) })
      expect(putRows).not.toHaveBeenCalled()
      await act(async () => { await vi.advanceTimersByTimeAsync(1900) })
      expect(putRows).not.toHaveBeenCalled()
      await act(async () => { await vi.advanceTimersByTimeAsync(200) })
      expect(putRows).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
