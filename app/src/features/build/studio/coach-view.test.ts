import { describe, expect, it } from 'vitest'
import type { Exercise } from '@/hooks/useExercises'
import type { CoachScript } from '@/hooks/useSessions'
import type { Workout, WorkoutRow } from '@/hooks/useWorkouts'
import type { RowDraft } from '@/lib/prescription'
import { equipmentOf, totalsView, warningsByKey } from './coach-view'

const row = (id: string, position: number): WorkoutRow => ({
  id, position, exercise_id: `e-${id}`, superset_group: null, prescription: { sets: [{ reps: 5, load: { kind: 'bodyweight' } }] },
  exercise: { id: `e-${id}`, name: id, load_type: 'weight', movement_pattern: 'squat', deleted: false },
})
const coach = (over: Partial<CoachScript> = {}): CoachScript => ({
  steps: [], totals: { steps: 0, timed_steps: 0, work_s: 0, rest_s: 0, estimated_s: 0 }, warnings: [], ...over,
})
const workout = (rows: WorkoutRow[], c: CoachScript = coach()): Workout => ({
  id: 'w', org_id: 'o', slug: 'w', name: 'W', description: null, est_duration_min: null, tags: [], cover: null, cover_url: null,
  rows, coach: c, created_by: null, created_at: '', updated_at: '',
})
const draft = (key: string, id: string | undefined, exercise_id = 'x'): RowDraft => ({ key, id, exercise_id }) as RowDraft
const ex = (id: string, equipment: Exercise['equipment']): Exercise => ({ id, equipment }) as Exercise

describe('warningsByKey', () => {
  it('maps a warning position to the server row at that position, then to the draft with its id', () => {
    const w = workout([row('r1', 0), row('r2', 1), row('r3', 2)], coach({
      warnings: [
        { code: 'rest_missing', position: 2, exercise: 'Rodd', message: '' },
        { code: 'intensity_missing', position: 0, exercise: 'Löpning', message: '' },
      ],
    }))
    const drafts = [draft('k3', 'r3'), draft('k1', 'r1'), draft('k2', 'r2')]
    expect(warningsByKey(w, drafts)).toEqual([
      { key: 'k3', code: 'rest_missing', exercise: 'Rodd' },
      { key: 'k1', code: 'intensity_missing', exercise: 'Löpning' },
    ])
  })

  it('drops a warning whose row is gone from the drafts or from the workout', () => {
    const w = workout([row('r1', 0), row('r2', 1)], coach({
      warnings: [
        { code: 'rest_missing', position: 1, exercise: 'Rodd', message: '' },
        { code: 'rest_missing', position: 7, exercise: 'Ingen', message: '' },
      ],
    }))
    expect(warningsByKey(w, [draft('k1', 'r1'), draft('new-1', undefined)])).toEqual([])
  })
})

describe('totalsView', () => {
  it('rounds the estimate to whole minutes, never 0 when there is time', () => {
    expect(totalsView(coach({ totals: { steps: 24, timed_steps: 4, work_s: 720, rest_s: 900, estimated_s: 3125 } }), 6))
      .toEqual({ minutes: 52, sets: 24, exercises: 6, workMinutes: 12 })
    expect(totalsView(coach({ totals: { steps: 1, timed_steps: 0, work_s: 0, rest_s: 0, estimated_s: 20 } }), 1).minutes).toBe(1)
    expect(totalsView(coach(), 0)).toEqual({ minutes: 0, sets: 0, exercises: 0, workMinutes: 0 })
  })
})

describe('equipmentOf', () => {
  const all = [ex('a', ['dumbbell', 'barbell']), ex('b', ['barbell', 'box']), ex('c', ['bodyweight']), ex('d', [])]
  it('is the distinct union in EQUIPMENT order', () => {
    expect(equipmentOf([draft('1', undefined, 'b'), draft('2', undefined, 'a'), draft('3', undefined, 'd')], all)).toEqual(['barbell', 'dumbbell', 'box'])
  })
  it('drops bodyweight when anything else is needed, keeps it alone', () => {
    expect(equipmentOf([draft('1', undefined, 'c'), draft('2', undefined, 'a')], all)).toEqual(['barbell', 'dumbbell'])
    expect(equipmentOf([draft('1', undefined, 'c')], all)).toEqual(['bodyweight'])
    expect(equipmentOf([draft('1', undefined, 'zzz')], all)).toEqual([])
  })
})
