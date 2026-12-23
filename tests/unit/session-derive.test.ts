import { describe, it, expect } from 'vitest'
import { actualsFromPrescribed, logsForVerdict } from '../../server/session/derive'
import { buildSnapshot, readSnapshot } from '../../server/session/snapshot'
import { summarize } from '../../server/session/shared'
import { buildCoachScript } from '../../server/coach/script'
import type { WorkoutDto } from '../../server/workout/shared'
import type { ProgramDayDto } from '../../server/program/shared'

const EX = '11111111-1111-4111-8111-111111111111'
const WE = '22222222-2222-4222-8222-222222222222'
const D1 = '33333333-3333-4333-8333-333333333333'

const row = (prescription: unknown) => ({
  position: 0, workout_exercise_id: WE, exercise_id: EX, exercise: { id: EX, name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat' }, superset_group: null,
  prescription: prescription as never,
})

/** server/session/derive.ts — the D6 copy rules; snapshot.ts; summarize(). */
describe('session derive', () => {
  it('done copies the prescribed values: reps / range→min / kg only for kind kg / rpe+rir from set or load / time / distance', () => {
    expect(actualsFromPrescribed({ reps: 5, load: { kind: 'kg', value: 80 } })).toEqual({ reps: 5, weight_kg: 80, time_s: null, distance_m: null, calories: null, rpe: null, rir: null })
    expect(actualsFromPrescribed({ reps_range: { min: 6, max: 8 }, load: { kind: 'percent_rm', value: 75, rm_reps: 1 } })).toEqual({ reps: 6, weight_kg: null, time_s: null, distance_m: null, calories: null, rpe: null, rir: null })
    expect(actualsFromPrescribed({ reps: 3, load: { kind: 'rpe', value: 8 } })).toEqual({ reps: 3, weight_kg: null, time_s: null, distance_m: null, calories: null, rpe: 8, rir: null })
    expect(actualsFromPrescribed({ reps: 3, load: { kind: 'rir', value: 2 }, rpe: 7 })).toEqual({ reps: 3, weight_kg: null, time_s: null, distance_m: null, calories: null, rpe: 7, rir: 2 })
    expect(actualsFromPrescribed({ reps: 3, load: { kind: 'kg', value: 60 }, rpe: 9, rir: 1 })).toEqual({ reps: 3, weight_kg: 60, time_s: null, distance_m: null, calories: null, rpe: 9, rir: 1 })
    expect(actualsFromPrescribed({ time_s: 40, load: { kind: 'bodyweight' } })).toEqual({ reps: null, weight_kg: null, time_s: 40, distance_m: null, calories: null, rpe: null, rir: null })
    expect(actualsFromPrescribed({ distance_m: 500, load: { kind: 'free', text: 'lugnt' } })).toEqual({ reps: null, weight_kg: null, time_s: null, distance_m: 500, calories: null, rpe: null, rir: null })
  })

  it('logsForVerdict: done → one row per prescribed set with actuals + prescribed; skipped → nulls; a set-less plan still logs one row', () => {
    const r = row({ sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 85 } }] })
    const done = logsForVerdict(r, { outcome: 'done', sets: null, adjustment_note: null })
    expect(done).toEqual([
      { exercise_id: EX, workout_exercise_id: WE, adjustment_note: null, set_number: 1, outcome: 'done', reps: 5, weight_kg: 80, time_s: null, distance_m: null, calories: null, rpe: null, rir: null, prescribed: { reps: 5, load: { kind: 'kg', value: 80 } } },
      { exercise_id: EX, workout_exercise_id: WE, adjustment_note: null, set_number: 2, outcome: 'done', reps: 5, weight_kg: 85, time_s: null, distance_m: null, calories: null, rpe: null, rir: null, prescribed: { reps: 5, load: { kind: 'kg', value: 85 } } },
    ])
    const skipped = logsForVerdict(r, { outcome: 'skipped', sets: null, adjustment_note: 'ont' })
    expect(skipped.map((l) => [l.set_number, l.outcome, l.reps, l.weight_kg, l.adjustment_note, l.prescribed?.reps])).toEqual([[1, 'skipped', null, null, 'ont', 5], [2, 'skipped', null, null, 'ont', 5]])
    const empty = logsForVerdict(row({ sets: [] }), { outcome: 'done', sets: null, adjustment_note: null })
    expect(empty).toEqual([{ exercise_id: EX, workout_exercise_id: WE, adjustment_note: null, set_number: 1, outcome: 'done', reps: null, weight_kg: null, time_s: null, distance_m: null, calories: null, rpe: null, rir: null, prescribed: null }])
  })

  it('logsForVerdict: adjusted → the athlete\'s sets; prescribed = plan[i], extra sets → null; fewer sets are fine', () => {
    const r = row({ sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 80 } }] })
    const three = logsForVerdict(r, { outcome: 'adjusted', adjustment_note: 'körde 3 set', sets: [
      { reps: 5, weight_kg: 80, time_s: null, distance_m: null, calories: null, rpe: null, rir: null },
      { reps: 4, weight_kg: 80, time_s: null, distance_m: null, calories: null, rpe: 9, rir: null },
      { reps: 3, weight_kg: 75, time_s: null, distance_m: null, calories: null, rpe: null, rir: 0 },
    ] })
    expect(three.map((l) => [l.set_number, l.outcome, l.reps, l.weight_kg, l.rpe, l.rir, l.prescribed, l.adjustment_note])).toEqual([
      [1, 'adjusted', 5, 80, null, null, { reps: 5, load: { kind: 'kg', value: 80 } }, 'körde 3 set'],
      [2, 'adjusted', 4, 80, 9, null, { reps: 5, load: { kind: 'kg', value: 80 } }, 'körde 3 set'],
      [3, 'adjusted', 3, 75, null, 0, null, 'körde 3 set'],
    ])
    const one = logsForVerdict(r, { outcome: 'adjusted', adjustment_note: null, sets: [{ reps: 2, weight_kg: null, time_s: null, distance_m: null, calories: null, rpe: null, rir: null }] })
    expect(one).toHaveLength(1)
    expect(one[0].prescribed).toEqual({ reps: 5, load: { kind: 'kg', value: 80 } })
  })

  it('buildSnapshot freezes workout + rows (with template row ids) + day + program; readSnapshot sorts rows and survives junk', () => {
    const workout: WorkoutDto = {
      id: 'w1', org_id: 'o', slug: 'pass-a', name: 'Pass A', description: 'Ben', translations: {}, est_duration_min: 45, tags: [], cover: null, cover_url: null, created_by: null, created_at: 'c', updated_at: 'u', blocks: {}, coach: buildCoachScript([]),
      rows: [
        { id: 'r2', position: 1, exercise_id: EX, superset_group: 'A', prescription: { sets: [{ reps: 8, load: { kind: 'bodyweight' } }] }, exercise: { id: EX, name: 'Utfall', load_type: 'bodyweight', movement_pattern: 'squat', deleted: false } },
        { id: 'r1', position: 0, exercise_id: EX, superset_group: null, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }, exercise: null },
      ],
    }
    const day: ProgramDayDto = { id: D1, workout_id: 'w1', sequence_index: 2, week_number: null, weekday: null, slot: 1, label: 'Dag 2 — Ben', notes: 'Lugnt', is_optional: false, translations: {}, workout: null }
    const s = buildSnapshot(workout, day, { id: 'p1', name: 'Grund', schedule_mode: 'sequence' })
    expect(s.workout).toEqual({ id: 'w1', name: 'Pass A', slug: 'pass-a', description: 'Ben', translations: {}, est_duration_min: 45 })
    expect(s.rows.map((r) => [r.position, r.workout_exercise_id, r.exercise.name, r.superset_group])).toEqual([[1, 'r2', 'Utfall', 'A'], [0, 'r1', '', null]])
    expect(s.day).toEqual({ id: D1, label: 'Dag 2 — Ben', notes: 'Lugnt', sequence_index: 2, week_number: null, weekday: null, is_optional: false, plan_item_id: null, plan_position: null })
    expect(s.program).toEqual({ id: 'p1', name: 'Grund', schedule_mode: 'sequence' })
    expect(readSnapshot(s).rows.map((r) => r.position)).toEqual([0, 1])
    expect(readSnapshot('junk').rows).toEqual([])
    expect(readSnapshot(null).day).toBeNull()
    expect(buildSnapshot(workout, null, null).day).toBeNull()
  })

  it('buildSnapshot: a plan item overrides the day\'s label/notes/is_optional and stamps plan_item_id/plan_position; no day (rest-marker-less item) still carries the item', () => {
    const workout: WorkoutDto = {
      id: 'w1', org_id: 'o', slug: 'pass-a', name: 'Pass A', description: null, translations: {}, est_duration_min: null, tags: [], cover: null, cover_url: null, created_by: null, created_at: 'c', updated_at: 'u', blocks: {}, coach: buildCoachScript([]), rows: [],
    }
    const day: ProgramDayDto = { id: D1, workout_id: 'w1', sequence_index: 2, week_number: null, weekday: null, slot: 1, label: 'Dag 2 — Ben', notes: 'Lugnt', is_optional: false, translations: {}, workout: null }
    const item = { id: 'item-1', position: 3, label: 'Extra pass', notes: 'Lagt till', is_optional: true }
    const withDay = buildSnapshot(workout, day, { id: 'p1', name: 'Grund', schedule_mode: 'sequence' }, item)
    expect(withDay.day).toEqual({ id: D1, label: 'Extra pass', notes: 'Lagt till', sequence_index: 2, week_number: null, weekday: null, is_optional: true, plan_item_id: 'item-1', plan_position: 3 })
    const withoutDay = buildSnapshot(workout, null, null, item)
    expect(withoutDay.day).toEqual({ id: 'item-1', label: 'Extra pass', notes: 'Lagt till', sequence_index: null, week_number: null, weekday: null, is_optional: true, plan_item_id: 'item-1', plan_position: 3 })
  })

  it('summarize counts the rows that have logs, by what each row amounts to', () => {
    const snap = readSnapshot({ rows: [row({}), { ...row({}), position: 1 }, { ...row({}), position: 2 }] })
    expect(summarize(snap, [])).toEqual({ rows_total: 3, rows_logged: 0, done: 0, adjusted: 0, skipped: 0 })
    expect(summarize(snap, [
      { position: 0, outcome: 'done' }, { position: 0, outcome: 'done' }, { position: 2, outcome: 'skipped' },
    ])).toEqual({ rows_total: 3, rows_logged: 2, done: 1, adjusted: 0, skipped: 1 })
  })
})
