import { describe, it, expect } from 'vitest'
import type { ProgramDay } from '@/hooks/usePrograms'
import type { WorkoutSummary } from '@/hooks/useWorkouts'
import { cellKey, dayFromDraft, dayTitle, draftFromDay, groupByCell, maxPlannedWeek, newRestDraft, newWorkoutDraft, validateDayDraft } from './program-days'

const day = (over: Partial<ProgramDay>): ProgramDay => ({
  id: 'd1', workout_id: 'w1', sequence_index: 1, week_number: null, weekday: null, slot: 1, label: null, notes: null, is_optional: false,
  workout: { id: 'w1', name: 'Pass A', est_duration_min: 45, exercise_count: 3, deleted: false, cover_url: null },
  ...over,
})
const summary: WorkoutSummary = { id: 'w2', org_id: 'o1', slug: 'pass-b', name: 'Pass B', description: null, est_duration_min: null, tags: [], exercise_count: 1, cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '' }

describe('program-days helpers (slice 5)', () => {
  it('draft ⇄ day round-trips a sequence day and keeps the id; sequence never sends week/weekday', () => {
    const d = draftFromDay(day({ label: 'Ben', notes: 'Hårt.', is_optional: true }))
    expect(d).toMatchObject({ key: 'd1', id: 'd1', label: 'Ben', notes: 'Hårt.', is_optional: true, week_number: null, weekday: null })
    expect(dayFromDraft(d)).toEqual({ id: 'd1', workout_id: 'w1', label: 'Ben', notes: 'Hårt.', is_optional: true, translations: {} })
  })

  it('weekly drafts carry the cell; new drafts have no id; empty label/notes become null', () => {
    const d = draftFromDay(day({ id: 'd2', sequence_index: null, week_number: 2, weekday: 5, slot: 2 }))
    expect(dayFromDraft(d)).toEqual({ id: 'd2', workout_id: 'w1', week_number: 2, weekday: 5, label: null, notes: null, is_optional: false, translations: {} })
    const n = newWorkoutDraft(summary, { week_number: 1, weekday: 3 })
    expect(n.id).toBeUndefined()
    expect(n.key).toBeTruthy()
    expect(dayFromDraft(n)).toEqual({ workout_id: 'w2', week_number: 1, weekday: 3, label: null, notes: null, is_optional: false, translations: {} })
    const r = newRestDraft('Vila')
    expect(dayFromDraft(r)).toEqual({ workout_id: null, label: 'Vila', notes: null, is_optional: false, translations: {} })
  })

  it('validateDayDraft: a day needs a workout or a label; titles fall back workout → rest', () => {
    expect(validateDayDraft(newRestDraft(''))).toBe('dayNeedsContent')
    expect(validateDayDraft(newRestDraft('Vila'))).toBeNull()
    expect(validateDayDraft(newWorkoutDraft(summary))).toBeNull()
    expect(dayTitle(newWorkoutDraft(summary), 'Vila')).toBe('Pass B')
    expect(dayTitle({ ...newWorkoutDraft(summary), label: ' Ben ' }, 'Vila')).toBe('Ben')
    expect(dayTitle(newRestDraft(''), 'Vila')).toBe('Vila')
  })

  it('groupByCell keeps array order inside a cell; maxPlannedWeek', () => {
    const a = newWorkoutDraft(summary, { week_number: 1, weekday: 1 })
    const b = newWorkoutDraft(summary, { week_number: 1, weekday: 1 })
    const c = newRestDraft('Vila', { week_number: 3, weekday: 7 })
    const seq = newWorkoutDraft(summary)
    const m = groupByCell([a, b, c, seq])
    expect(m.get(cellKey(1, 1))?.map((d) => d.key)).toEqual([a.key, b.key])
    expect(m.get(cellKey(3, 7))?.map((d) => d.key)).toEqual([c.key])
    expect(m.size).toBe(2)
    expect(maxPlannedWeek([a, b, c])).toBe(3)
    expect(maxPlannedWeek([seq])).toBe(0)
  })
})
