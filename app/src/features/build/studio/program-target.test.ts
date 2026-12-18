import { describe, expect, it } from 'vitest'
import type { WorkoutSummary } from '@/hooks/useWorkouts'
import { newRestDraft, newWorkoutDraft, type DayDraft } from '@/lib/program-days'
import { addDay, copyInWeek, defaultTarget, initialDayKey, nextFreeCell, replaceWorkout, sharedCount } from './program-target'

const w = (id: string): WorkoutSummary => ({ id, org_id: 'o1', slug: id, name: `Pass ${id}`, description: null, est_duration_min: 30, tags: [], exercise_count: 4, cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '' })
const seq = (key: string, workout: string | null, id?: string): DayDraft => ({ ...(workout ? newWorkoutDraft(w(workout)) : newRestDraft('Vila')), key, ...(id ? { id } : {}) })
const wk = (key: string, week: number, weekday: number, workout: string | null = 'a'): DayDraft => ({ ...(workout ? newWorkoutDraft(w(workout), { week_number: week, weekday }) : newRestDraft('Vila', { week_number: week, weekday })), key })

describe('program-target', () => {
  it('initialDayKey: the ?day id when it exists, else the first day with a live workout, else the first day', () => {
    const ds = [seq('k1', null, 'd1'), seq('k2', 'a', 'd2'), seq('k3', 'b', 'd3')]
    expect(initialDayKey(ds, 'd3')).toBe('k3')
    expect(initialDayKey(ds, 'gone')).toBe('k2')
    expect(initialDayKey(ds, null)).toBe('k2')
    const deleted = { ...seq('k4', 'c'), workout: { ...seq('k4', 'c').workout!, deleted: true } }
    expect(initialDayKey([seq('k1', null), deleted], null)).toBe('k1')
    expect(initialDayKey([], null)).toBeNull()
  })

  it('nextFreeCell: the next empty weekday after the selected day in its week, wrapping inside the week; a full week → the selected cell', () => {
    const ds = [wk('a', 2, 1), wk('b', 2, 3), wk('c', 2, 4)]
    expect(nextFreeCell(ds, ds[1]!)).toEqual({ week_number: 2, weekday: 5 })
    expect(nextFreeCell(ds, ds[0]!)).toEqual({ week_number: 2, weekday: 2 })
    const sunday = wk('s', 1, 7)
    expect(nextFreeCell([sunday], sunday)).toEqual({ week_number: 1, weekday: 1 })
    const full = [1, 2, 3, 4, 5, 6, 7].map((d) => wk(`f${d}`, 1, d))
    expect(nextFreeCell(full, full[2]!)).toEqual({ week_number: 1, weekday: 3 })
    // nothing selected: week 1, the first free weekday
    expect(nextFreeCell([wk('m', 1, 1)], null)).toEqual({ week_number: 1, weekday: 2 })
  })

  it('defaultTarget: sequence → after the selected day (or the last); weekly → the next free cell', () => {
    const ds = [seq('k1', 'a'), seq('k2', 'b')]
    expect(defaultTarget('sequence', ds, 'k1')).toEqual({ kind: 'after', key: 'k1' })
    expect(defaultTarget('sequence', ds, null)).toEqual({ kind: 'after', key: 'k2' })
    expect(defaultTarget('sequence', [], null)).toEqual({ kind: 'after', key: null })
    const wks = [wk('a', 1, 1)]
    expect(defaultTarget('weekly', wks, 'a')).toEqual({ kind: 'cell', cell: { week_number: 1, weekday: 2 } })
  })

  it('addDay: after a day / at the end (sequence); into a cell as its last slot (weekly)', () => {
    const ds = [seq('k1', 'a'), seq('k2', 'b'), seq('k3', 'c')]
    const n = seq('n', 'x')
    expect(addDay(ds, { kind: 'after', key: 'k1' }, n).map((d) => d.key)).toEqual(['k1', 'n', 'k2', 'k3'])
    expect(addDay(ds, { kind: 'after', key: null }, n).map((d) => d.key)).toEqual(['k1', 'k2', 'k3', 'n'])
    expect(addDay(ds, { kind: 'after', key: 'gone' }, n).map((d) => d.key)).toEqual(['k1', 'k2', 'k3', 'n'])
    const wks = [wk('a', 1, 1), wk('b', 1, 2)]
    const placed = addDay(wks, { kind: 'cell', cell: { week_number: 1, weekday: 1 } }, seq('n', 'x'))
    expect(placed.map((d) => [d.key, d.week_number, d.weekday])).toEqual([['a', 1, 1], ['b', 1, 2], ['n', 1, 1]])
  })

  it('replaceWorkout swaps only that day\'s workout ref; sharedCount counts the days that use a workout', () => {
    const ds = [seq('k1', 'a'), seq('k2', 'a'), seq('k3', 'b')]
    const ref = { id: 'z', name: 'Pass z', est_duration_min: null, exercise_count: 0, deleted: false }
    const next = replaceWorkout(ds, 'k2', ref)
    expect(next.map((d) => d.workout?.id)).toEqual(['a', 'z', 'b'])
    expect(next[1]!.key).toBe('k2')
    expect(sharedCount(ds, 'a')).toBe(2)
    expect(sharedCount(ds, 'b')).toBe(1)
    expect(sharedCount(next, 'a')).toBe(1)
  })

  it('copyInWeek: the copy that took a replaced day\'s place — same weekday and slot, else that weekday, else the week\'s first day', () => {
    const at = (key: string, week: number, weekday: number): DayDraft => ({ ...newRestDraft('Vila', { week_number: week, weekday }), key })
    const prev = [at('a', 1, 3), at('b', 1, 3), at('x', 2, 3), at('y', 2, 3), at('z', 2, 6)]
    const next = [at('a', 1, 3), at('b', 1, 3), at('a2', 2, 3), at('b2', 2, 3)]
    expect(copyInWeek(prev, next, 'y', 2)).toBe('b2')
    expect(copyInWeek(prev, next, 'x', 2)).toBe('a2')
    expect(copyInWeek(prev, [...next, at('c2', 2, 1)].sort((p, q) => p.weekday! - q.weekday!), 'z', 2)).toBe('c2')
    expect(copyInWeek(prev, [at('a', 1, 3)], 'z', 2)).toBeNull()
  })
})
