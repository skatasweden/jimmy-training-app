import { describe, expect, it } from 'vitest'
import { draftFromRow, rowFromDraft, type RowDraft } from './prescription'
import type { WorkoutRow } from '@/hooks/useWorkouts'
import { groupAsSuperset, insertAfter, isContiguous, moveBlock, nextFreeGroup, removeKeys, starterDraft, swapExercise, ungroup } from './workout-rows'

const row = (id: string, group: string | null = null): WorkoutRow => ({
  id, position: 0, exercise_id: `e-${id}`, superset_group: group,
  prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }], rest_s: 90, tempo: '3-1-1', notes: 'Djupt.' },
  exercise: { id: `e-${id}`, name: `Ex ${id}`, load_type: 'weight', movement_pattern: 'squat', deleted: false },
})
const list = (...groups: Array<string | null>) => groups.map((g, i) => draftFromRow(row(`r${i + 1}`, g)))
const keys = (ds: RowDraft[]) => ds.map((d) => d.key)
const groups = (ds: RowDraft[]) => ds.map((d) => d.superset_group)

describe('starterDraft — the phone\'s starter row, moved', () => {
  it('3 × 10 reps / 3 × 30 s / 3 × 400 m by load type, rest 60, no id', () => {
    const kg = rowFromDraft(starterDraft({ id: 'e1', name: 'Knäböj', load_type: 'weight' }))
    expect(kg).toEqual({ exercise_id: 'e1', superset_group: null, prescription: { sets: [1, 2, 3].map(() => ({ reps: 10, load: { kind: 'kg' } })), rest_s: 60 } })
    expect(rowFromDraft(starterDraft({ id: 'e2', name: 'Plankan', load_type: 'time' })).prescription.sets[0]).toEqual({ time_s: 30, load: { kind: 'free' } })
    expect(rowFromDraft(starterDraft({ id: 'e3', name: 'Löpning', load_type: 'distance' })).prescription.sets[0]).toEqual({ distance_m: 400, load: { kind: 'free' } })
    const a = starterDraft({ id: 'e1', name: 'Knäböj', load_type: 'weight' })
    const b = starterDraft({ id: 'e1', name: 'Knäböj', load_type: 'weight' })
    expect(a.key).not.toBe(b.key)
    expect(a.id).toBeUndefined()
  })
})

describe('insertAfter', () => {
  const ds = list(null, null, null)
  const add = [starterDraft({ id: 'x', name: 'X', load_type: 'weight' })]
  it('after a middle row, after the last, and appended for an unknown or no anchor', () => {
    expect(keys(insertAfter(ds, 'r2', add))).toEqual(['r1', 'r2', add[0].key, 'r3'])
    expect(keys(insertAfter(ds, 'r3', add))).toEqual(['r1', 'r2', 'r3', add[0].key])
    expect(keys(insertAfter(ds, 'gone', add))).toEqual(['r1', 'r2', 'r3', add[0].key])
    expect(keys(insertAfter(ds, null, add))).toEqual(['r1', 'r2', 'r3', add[0].key])
    expect(keys(insertAfter([], null, add))).toEqual([add[0].key])
  })
})

describe('isContiguous', () => {
  const ds = list(null, null, null, null)
  it('true for one unbroken run in any order; false for gaps, unknown keys and nothing', () => {
    expect(isContiguous(ds, ['r3', 'r2'])).toBe(true)
    expect(isContiguous(ds, ['r1'])).toBe(true)
    expect(isContiguous(ds, ['r1', 'r3'])).toBe(false)
    expect(isContiguous(ds, ['r1', 'nope'])).toBe(false)
    expect(isContiguous(ds, [])).toBe(false)
  })
})

describe('moveBlock', () => {
  const ds = list(null, null, null, null)
  it('moves a contiguous block one step; no-op at the edges or when not contiguous', () => {
    expect(keys(moveBlock(ds, ['r2', 'r3'], -1))).toEqual(['r2', 'r3', 'r1', 'r4'])
    expect(keys(moveBlock(ds, ['r3', 'r2'], 1))).toEqual(['r1', 'r4', 'r2', 'r3'])
    expect(moveBlock(ds, ['r1'], -1)).toBe(ds)
    expect(moveBlock(ds, ['r4', 'r3'], 1)).toBe(ds)
    expect(moveBlock(ds, ['r1', 'r3'], 1)).toBe(ds)
  })
})

describe('nextFreeGroup', () => {
  it('the first unused letter, case-insensitive; after Z come AA, AB … (letters only, so a label never reads as a number)', () => {
    expect(nextFreeGroup(list(null))).toBe('A')
    expect(nextFreeGroup(list('A', 'C'))).toBe('B')
    expect(nextFreeGroup(list('a', ' b '))).toBe('C')
    const all = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
    expect(nextFreeGroup(list(...all))).toBe('AA')
    expect(nextFreeGroup(list(...all, 'AA'))).toBe('AB')
    expect(nextFreeGroup(list(...all, ...all.map((l) => `A${l}`)))).toBe('BA')
  })
})

describe('groupAsSuperset', () => {
  it('gives two contiguous rows the next free letter', () => {
    expect(groups(groupAsSuperset(list(null, 'A', null, null), ['r3', 'r4']))).toEqual(['', 'A', 'B', 'B'])
  })
  it('a group left with one row loses its letter (rows 1–2 in A, group rows 2–3 → row 1 loses A)', () => {
    expect(groups(groupAsSuperset(list('A', 'A', null), ['r2', 'r3']))).toEqual(['', 'B', 'B'])
  })
  it('is a no-op for one row or rows that are not next to each other', () => {
    const ds = list(null, null, null)
    expect(groupAsSuperset(ds, ['r1'])).toBe(ds)
    expect(groupAsSuperset(ds, ['r1', 'r3'])).toBe(ds)
  })
})

describe('ungroup', () => {
  it('clears every row of every touched group, leaves the others', () => {
    expect(groups(ungroup(list('A', 'A', 'A', 'B', 'B'), ['r2']))).toEqual(['', '', '', 'B', 'B'])
    expect(groups(ungroup(list('a', 'A', 'B', 'B', null), ['r1', 'r3']))).toEqual(['', '', '', '', ''])
    expect(groups(ungroup(list('A', 'A', null), ['r3']))).toEqual(['A', 'A', ''])
  })
})

describe('swapExercise', () => {
  it('changes only the exercise: key, id, group, sets, rest, tempo, notes and raw stay', () => {
    const d = { ...draftFromRow(row('r1', 'A')), raw: undefined }
    const s = swapExercise(d, { id: 'e9', name: 'Frontböj', load_type: 'weight' })
    expect(s.exercise_id).toBe('e9')
    expect(s.exercise).toEqual({ name: 'Frontböj', load_type: 'weight', deleted: false })
    for (const k of ['key', 'id', 'superset_group', 'sets', 'set_count', 'uniform', 'rest_s', 'tempo', 'notes', 'raw', 'target_kind', 'load_kind'] as const) expect(s[k]).toEqual(d[k])
    const raw = { sets: [{ time_s: 60, load: { kind: 'zone' as const, value: 2 } }, { distance_m: 400, load: { kind: 'kg' as const, value: 5 } }] }
    const r = draftFromRow({ ...row('r2'), prescription: raw })
    expect(swapExercise(r, { id: 'e8', name: 'Y', load_type: 'weight' }).raw).toBe(raw)
  })

  it('to another load type: that type\'s starter prescription, keeping the set count and the rest', () => {
    const d = draftFromRow({ ...row('r1', 'A'), prescription: { sets: [1, 2, 3, 4].map(() => ({ reps: 5, load: { kind: 'kg' as const, value: 80 }, rest_s: 45 })), rest_s: 90, notes: 'Djupt.' } })
    const s = swapExercise(d, { id: 'e9', name: 'Plankan', load_type: 'time' })
    expect(s.exercise).toEqual({ name: 'Plankan', load_type: 'time', deleted: false })
    for (const k of ['key', 'id', 'superset_group', 'notes'] as const) expect(s[k]).toEqual(d[k])
    expect(rowFromDraft(s).prescription).toEqual({ sets: [1, 2, 3, 4].map(() => ({ time_s: 30, load: { kind: 'free' }, rest_s: 45 })), rest_s: 90, notes: 'Djupt.' })
    // a row the builder could not express starts over too
    const raw = draftFromRow({ ...row('r2'), prescription: { sets: [{ time_s: 60, load: { kind: 'zone', value: 2 } }, { distance_m: 400, load: { kind: 'kg', value: 5 } }], rest_s: 30 } })
    const t = swapExercise(raw, { id: 'e8', name: 'Knäböj', load_type: 'bodyweight' })
    expect(t.raw).toBeUndefined()
    expect(rowFromDraft(t).prescription).toEqual({ sets: [1, 2].map(() => ({ reps: 10, load: { kind: 'bodyweight' } })), rest_s: 30 })
  })
})

describe('removeKeys', () => {
  it('removes the rows; undo puts them back at their old indices', () => {
    const ds = list(null, null, null, null)
    const { next, undo } = removeKeys(ds, ['r2', 'r4'])
    expect(keys(next)).toEqual(['r1', 'r3'])
    expect(keys(undo())).toEqual(['r1', 'r2', 'r3', 'r4'])
  })
  it('undo onto a list that changed since: the removed rows come back where they were, without their server id (the save deleted them)', () => {
    const ds = list(null, null, null)
    const { next, undo } = removeKeys(ds, ['r1'])
    const edited = next.map((d) => (d.key === 'r3' ? { ...d, notes: 'ny' } : d))
    const back = undo(edited)
    expect(keys(back)).toEqual(['r1', 'r2', 'r3'])
    expect(back[0].id).toBeUndefined()
    expect(back[2].notes).toBe('ny')
    expect(rowFromDraft(back[1]).id).toBe('r2')
  })
})
