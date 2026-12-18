import { describe, it, expect } from 'vitest'
import type { ProgramDay } from '@/hooks/usePrograms'
import type { WorkoutSummary } from '@/hooks/useWorkouts'
import { canAddDays, cellKey, copyWeek, dayFromDraft, dayTitle, draftFromDay, duplicateDay, followAdoptedKey, groupByCell, maxPlannedWeek, newRestDraft, newWorkoutDraft, validateDayDraft, weekDays, type DayDraft, type DayWorkoutRef } from './program-days'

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

describe('duplicating days and weeks (spec 2026-12-18 §8.4)', () => {
  const seqDays = () => [day({ id: 'd1', label: 'Ben' }), day({ id: 'd2', workout_id: null, workout: null, label: 'Vila' }), day({ id: 'd3', notes: 'Lugnt.', is_optional: true, translations: { en: { name: 'Legs' } } })].map(draftFromDay)
  const wk = (id: string, week: number, weekday: number, workoutId: string | null, label: string | null = null) =>
    draftFromDay(day({ id, sequence_index: null, week_number: week, weekday, label, workout_id: workoutId, workout: workoutId ? { id: workoutId, name: `Pass ${workoutId}`, est_duration_min: 30, exercise_count: 2, deleted: false, cover_url: null } : null }))
  const keys = (ds: DayDraft[]) => ds.map((d) => d.key)

  it('duplicateDay (sequence): the copy sits right after the original — fresh key, no id, same workout, label, notes, valfritt, translations', () => {
    const ds = seqDays()
    const next = duplicateDay(ds, 'd3')
    expect(next).toHaveLength(4)
    expect(keys(next).slice(0, 3)).toEqual(['d1', 'd2', 'd3'])
    const copy = next[3]!
    expect(copy.key).not.toBe('d3')
    expect('id' in copy).toBe(false)
    expect(copy).toMatchObject({ workout: ds[2]!.workout, label: '', notes: 'Lugnt.', is_optional: true, translations: { en: { name: 'Legs' } }, week_number: null, weekday: null })
    // in the middle: right after the original, the rest keeps its order
    const mid = duplicateDay(ds, 'd1')
    expect(mid.map((d) => d.label)).toEqual(['Ben', 'Ben', 'Vila', ''])
    expect(mid[1]!.id).toBeUndefined()
    expect(dayFromDraft(mid[1]!)).toEqual({ workout_id: 'w1', label: 'Ben', notes: null, is_optional: false, translations: {} })
    // the original array is never mutated
    expect(keys(ds)).toEqual(['d1', 'd2', 'd3'])
  })

  it('duplicateDay (weekly): the copy is the next slot of the same cell; unknown key → unchanged', () => {
    const ds = [wk('a', 1, 1, 'w1'), wk('b', 1, 3, 'w2'), wk('c', 1, 1, 'w3')]
    const next = duplicateDay(ds, 'a')
    const cell = groupByCell(next).get(cellKey(1, 1))!
    expect(cell.map((d) => d.workout?.id)).toEqual(['w1', 'w1', 'w3'])
    expect(cell[0]!.key).toBe('a')
    expect(cell[1]!.id).toBeUndefined()
    expect(cell[1]).toMatchObject({ week_number: 1, weekday: 1 })
    expect(duplicateDay(ds, 'nope')).toBe(ds)
  })

  it('weekDays lists a week in array (= slot) order', () => {
    const ds = [wk('a', 2, 3, 'w1'), wk('b', 1, 1, 'w2'), wk('c', 2, 1, 'w3'), wk('d', 2, 3, 'w4')]
    expect(keys(weekDays(ds, 2))).toEqual(['a', 'c', 'd'])
    expect(weekDays(ds, 5)).toEqual([])
  })

  it('copyWeek replace: the target week loses its own days; the copies keep weekday and slot order, carry the new week, no ids, fresh keys', () => {
    const ds = [wk('a', 1, 1, 'w1'), wk('b', 1, 1, 'w2'), wk('c', 1, 4, null, 'Vila'), wk('x', 2, 2, 'w9'), wk('y', 3, 5, 'w8')]
    const next = copyWeek(ds, 1, 2, 'replace')
    expect(next.find((d) => d.key === 'x')).toBeUndefined()
    const w2 = weekDays(next, 2)
    expect(w2.map((d) => [d.weekday, d.workout?.id ?? null, d.label])).toEqual([[1, 'w1', ''], [1, 'w2', ''], [4, null, 'Vila']])
    for (const d of w2) {
      expect(d.id).toBeUndefined()
      expect(['a', 'b', 'c']).not.toContain(d.key)
    }
    expect(new Set(keys(next)).size).toBe(next.length)
    // week 1 and week 3 are untouched
    expect(weekDays(next, 1).map((d) => d.key)).toEqual(['a', 'b', 'c'])
    expect(weekDays(next, 3).map((d) => d.key)).toEqual(['y'])
    expect(groupByCell(next).get(cellKey(2, 1))!.map((d) => d.workout?.id)).toEqual(['w1', 'w2'])
  })

  it('copyWeek append: the target keeps its days and the copies follow them in each cell', () => {
    const ds = [wk('x', 2, 1, 'w9'), wk('a', 1, 1, 'w1'), wk('b', 1, 2, 'w2')]
    const next = copyWeek(ds, 1, 2, 'append')
    expect(groupByCell(next).get(cellKey(2, 1))!.map((d) => d.workout?.id)).toEqual(['w9', 'w1'])
    expect(groupByCell(next).get(cellKey(2, 1))![0]!.key).toBe('x')
    expect(groupByCell(next).get(cellKey(2, 2))!.map((d) => d.workout?.id)).toEqual(['w2'])
    expect(next).toHaveLength(5)
  })

  it('copyWeek into an empty (new) week; from an empty week or onto itself → unchanged', () => {
    const ds = [wk('a', 1, 6, 'w1'), wk('b', 1, 7, null, 'Vila')]
    const next = copyWeek(ds, 1, 5, 'replace')
    expect(weekDays(next, 5).map((d) => [d.weekday, d.workout?.id ?? null, d.label])).toEqual([[6, 'w1', ''], [7, null, 'Vila']])
    expect(maxPlannedWeek(next)).toBe(5)
    expect(copyWeek(ds, 3, 1, 'replace')).toBe(ds)
    expect(copyWeek(ds, 1, 1, 'append')).toBe(ds)
  })

  it('copyWeek with remap: every copy points at the remapped workout; rest days stay rest days', () => {
    const ds = [wk('a', 1, 1, 'w1'), wk('b', 1, 3, 'w1'), wk('c', 1, 5, 'w2'), wk('d', 1, 7, null, 'Vila')]
    const own: Record<string, DayWorkoutRef> = { w1: { id: 'c1', name: 'Pass w1 (kopia)', est_duration_min: 30, exercise_count: 2, deleted: false } }
    const remap = (w: DayWorkoutRef) => own[w.id] ?? w
    const next = copyWeek(ds, 1, 2, 'replace', remap)
    expect(weekDays(next, 2).map((d) => d.workout?.id ?? null)).toEqual(['c1', 'c1', 'w2', null])
    // the source week is never remapped
    expect(weekDays(next, 1).map((d) => d.workout?.id ?? null)).toEqual(['w1', 'w1', 'w2', null])
  })

  it('canAddDays guards PROGRAM_LIMITS.daysMax (400)', () => {
    const many = (n: number) => Array.from({ length: n }, () => newRestDraft('Vila'))
    expect(canAddDays(many(399), 1)).toBe(true)
    expect(canAddDays(many(400), 1)).toBe(false)
    expect(canAddDays(many(400), 0)).toBe(true)
    expect(canAddDays(many(10), -3)).toBe(true)
  })

  it('followAdoptedKey: a selected new day keeps being selected after its save swaps the key for the server id', () => {
    const before = [draftFromDay(day({ id: 'd1' })), newWorkoutDraft(summary)]
    const tmp = before[1]!.key
    const after = [before[0]!, { ...before[1]!, key: 's9', id: 's9' }]
    expect(followAdoptedKey(before, after, tmp)).toBe('s9')
    expect(followAdoptedKey(before, before, tmp)).toBe(tmp)
    expect(followAdoptedKey(before, after, 'd1')).toBe('d1')
    expect(followAdoptedKey(before, after, null)).toBeNull()
    // the day was removed (not adopted) → nothing to follow
    expect(followAdoptedKey(before, [before[0]!], tmp)).toBeNull()
    // something else sits there now (not an adopted copy of it) → nothing to follow
    expect(followAdoptedKey(before, [before[0]!, draftFromDay(day({ id: 'd7' }))], tmp)).toBeNull()
  })
})
