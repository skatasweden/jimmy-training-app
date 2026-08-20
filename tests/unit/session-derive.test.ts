import { describe, it, expect } from 'vitest'
import { actualsFromPrescribed, logsForVerdict } from '../../server/session/derive'
import { buildSnapshot, readSnapshot } from '../../server/session/snapshot'
import { summarize } from '../../server/session/shared'
import { planCursorAdvance } from '../../server/assignment/advance'
import type { WorkoutDto } from '../../server/workout/shared'
import type { ProgramDayDto } from '../../server/program/shared'

const EX = '11111111-1111-4111-8111-111111111111'
const WE = '22222222-2222-4222-8222-222222222222'
const D1 = '33333333-3333-4333-8333-333333333333'
const D2 = '44444444-4444-4444-8444-444444444444'
const D3 = '55555555-5555-4555-8555-555555555555'

const row = (prescription: unknown) => ({
  position: 0, workout_exercise_id: WE, exercise_id: EX, exercise: { id: EX, name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat' }, superset_group: null,
  prescription: prescription as never,
})

/** server/session/derive.ts — the D6 copy rules; snapshot.ts; summarize(); planCursorAdvance (D9). */
describe('session derive', () => {
  it('done copies the prescribed values: reps / range→min / kg only for kind kg / rpe+rir from set or load / time / distance', () => {
    expect(actualsFromPrescribed({ reps: 5, load: { kind: 'kg', value: 80 } })).toEqual({ reps: 5, weight_kg: 80, time_s: null, distance_m: null, rpe: null, rir: null })
    expect(actualsFromPrescribed({ reps_range: { min: 6, max: 8 }, load: { kind: 'percent_rm', value: 75, rm_reps: 1 } })).toEqual({ reps: 6, weight_kg: null, time_s: null, distance_m: null, rpe: null, rir: null })
    expect(actualsFromPrescribed({ reps: 3, load: { kind: 'rpe', value: 8 } })).toEqual({ reps: 3, weight_kg: null, time_s: null, distance_m: null, rpe: 8, rir: null })
    expect(actualsFromPrescribed({ reps: 3, load: { kind: 'rir', value: 2 }, rpe: 7 })).toEqual({ reps: 3, weight_kg: null, time_s: null, distance_m: null, rpe: 7, rir: 2 })
    expect(actualsFromPrescribed({ reps: 3, load: { kind: 'kg', value: 60 }, rpe: 9, rir: 1 })).toEqual({ reps: 3, weight_kg: 60, time_s: null, distance_m: null, rpe: 9, rir: 1 })
    expect(actualsFromPrescribed({ time_s: 40, load: { kind: 'bodyweight' } })).toEqual({ reps: null, weight_kg: null, time_s: 40, distance_m: null, rpe: null, rir: null })
    expect(actualsFromPrescribed({ distance_m: 500, load: { kind: 'free', text: 'lugnt' } })).toEqual({ reps: null, weight_kg: null, time_s: null, distance_m: 500, rpe: null, rir: null })
  })

  it('logsForVerdict: done → one row per prescribed set with actuals + prescribed; skipped → nulls; a set-less plan still logs one row', () => {
    const r = row({ sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 85 } }] })
    const done = logsForVerdict(r, { outcome: 'done', sets: null, adjustment_note: null })
    expect(done).toEqual([
      { exercise_id: EX, workout_exercise_id: WE, adjustment_note: null, set_number: 1, outcome: 'done', reps: 5, weight_kg: 80, time_s: null, distance_m: null, rpe: null, rir: null, prescribed: { reps: 5, load: { kind: 'kg', value: 80 } } },
      { exercise_id: EX, workout_exercise_id: WE, adjustment_note: null, set_number: 2, outcome: 'done', reps: 5, weight_kg: 85, time_s: null, distance_m: null, rpe: null, rir: null, prescribed: { reps: 5, load: { kind: 'kg', value: 85 } } },
    ])
    const skipped = logsForVerdict(r, { outcome: 'skipped', sets: null, adjustment_note: 'ont' })
    expect(skipped.map((l) => [l.set_number, l.outcome, l.reps, l.weight_kg, l.adjustment_note, l.prescribed?.reps])).toEqual([[1, 'skipped', null, null, 'ont', 5], [2, 'skipped', null, null, 'ont', 5]])
    const empty = logsForVerdict(row({ sets: [] }), { outcome: 'done', sets: null, adjustment_note: null })
    expect(empty).toEqual([{ exercise_id: EX, workout_exercise_id: WE, adjustment_note: null, set_number: 1, outcome: 'done', reps: null, weight_kg: null, time_s: null, distance_m: null, rpe: null, rir: null, prescribed: null }])
  })

  it('logsForVerdict: adjusted → the athlete\'s sets; prescribed = plan[i], extra sets → null; fewer sets are fine', () => {
    const r = row({ sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 80 } }] })
    const three = logsForVerdict(r, { outcome: 'adjusted', adjustment_note: 'körde 3 set', sets: [
      { reps: 5, weight_kg: 80, time_s: null, distance_m: null, rpe: null, rir: null },
      { reps: 4, weight_kg: 80, time_s: null, distance_m: null, rpe: 9, rir: null },
      { reps: 3, weight_kg: 75, time_s: null, distance_m: null, rpe: null, rir: 0 },
    ] })
    expect(three.map((l) => [l.set_number, l.outcome, l.reps, l.weight_kg, l.rpe, l.rir, l.prescribed, l.adjustment_note])).toEqual([
      [1, 'adjusted', 5, 80, null, null, { reps: 5, load: { kind: 'kg', value: 80 } }, 'körde 3 set'],
      [2, 'adjusted', 4, 80, 9, null, { reps: 5, load: { kind: 'kg', value: 80 } }, 'körde 3 set'],
      [3, 'adjusted', 3, 75, null, 0, null, 'körde 3 set'],
    ])
    const one = logsForVerdict(r, { outcome: 'adjusted', adjustment_note: null, sets: [{ reps: 2, weight_kg: null, time_s: null, distance_m: null, rpe: null, rir: null }] })
    expect(one).toHaveLength(1)
    expect(one[0].prescribed).toEqual({ reps: 5, load: { kind: 'kg', value: 80 } })
  })

  it('buildSnapshot freezes workout + rows (with template row ids) + day + program; readSnapshot sorts rows and survives junk', () => {
    const workout: WorkoutDto = {
      id: 'w1', org_id: 'o', slug: 'pass-a', name: 'Pass A', description: 'Ben', est_duration_min: 45, tags: [], cover: null, cover_url: null, created_by: null, created_at: 'c', updated_at: 'u',
      rows: [
        { id: 'r2', position: 1, exercise_id: EX, superset_group: 'A', prescription: { sets: [{ reps: 8, load: { kind: 'bodyweight' } }] }, exercise: { id: EX, name: 'Utfall', load_type: 'bodyweight', movement_pattern: 'squat', deleted: false } },
        { id: 'r1', position: 0, exercise_id: EX, superset_group: null, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }, exercise: null },
      ],
    }
    const day: ProgramDayDto = { id: D1, workout_id: 'w1', sequence_index: 2, week_number: null, weekday: null, slot: 1, label: 'Dag 2 — Ben', notes: 'Lugnt', is_optional: false, workout: null }
    const s = buildSnapshot(workout, day, { id: 'p1', name: 'Grund', schedule_mode: 'sequence' })
    expect(s.workout).toEqual({ id: 'w1', name: 'Pass A', slug: 'pass-a', description: 'Ben', est_duration_min: 45 })
    expect(s.rows.map((r) => [r.position, r.workout_exercise_id, r.exercise.name, r.superset_group])).toEqual([[1, 'r2', 'Utfall', 'A'], [0, 'r1', '', null]])
    expect(s.day).toEqual({ id: D1, label: 'Dag 2 — Ben', notes: 'Lugnt', sequence_index: 2, week_number: null, weekday: null, is_optional: false })
    expect(s.program).toEqual({ id: 'p1', name: 'Grund', schedule_mode: 'sequence' })
    expect(readSnapshot(s).rows.map((r) => r.position)).toEqual([0, 1])
    expect(readSnapshot('junk').rows).toEqual([])
    expect(readSnapshot(null).day).toBeNull()
    expect(buildSnapshot(workout, null, null).day).toBeNull()
  })

  it('summarize counts distinct positions per outcome (all sets of a row share it)', () => {
    const snap = readSnapshot({ rows: [row({}), { ...row({}), position: 1 }, { ...row({}), position: 2 }] })
    expect(summarize(snap, [])).toEqual({ rows_total: 3, rows_logged: 0, done: 0, adjusted: 0, skipped: 0 })
    expect(summarize(snap, [
      { position: 0, outcome: 'done' }, { position: 0, outcome: 'done' }, { position: 2, outcome: 'skipped' },
    ])).toEqual({ rows_total: 3, rows_logged: 2, done: 1, adjusted: 0, skipped: 1 })
  })

  it('planCursorAdvance (pure D9/D10): only the current next day of an active sequence assignment advances; last day completes', () => {
    const days = [
      { id: D1, workout_id: 'w', sequence_index: 1, week_number: null, weekday: null, slot: 1, label: null, notes: null, is_optional: false, workout: null },
      { id: D2, workout_id: null, sequence_index: 2, week_number: null, weekday: null, slot: 1, label: 'Vila', notes: null, is_optional: false, workout: null },
      { id: D3, workout_id: 'w', sequence_index: 3, week_number: null, weekday: null, slot: 1, label: null, notes: null, is_optional: false, workout: null },
    ] as ProgramDayDto[]
    const seq = { schedule_mode: 'sequence' as const, days }
    const active = { id: 'a', status: 'active' as const, start_date: '2026-08-10', cursor_sequence_index: 0 }
    expect(planCursorAdvance(seq, active, D1, '2026-08-19')).toEqual({ ok: true, plan: { assignmentId: 'a', expected: 0, next: 1, complete: false } })
    expect(planCursorAdvance(seq, active, D2, '2026-08-19')).toEqual({ ok: false, status: 409, error: 'cursor_moved' })
    expect(planCursorAdvance(seq, { ...active, cursor_sequence_index: 2 }, D3, '2026-08-19')).toEqual({ ok: true, plan: { assignmentId: 'a', expected: 2, next: 3, complete: true } })
    expect(planCursorAdvance(seq, { ...active, cursor_sequence_index: 3 }, D3, '2026-08-19')).toEqual({ ok: false, status: 409, error: 'cursor_moved' })
    expect(planCursorAdvance(seq, { ...active, status: 'paused' }, D1, '2026-08-19')).toEqual({ ok: false, status: 409, error: 'not_active' })
    expect(planCursorAdvance({ schedule_mode: 'weekly', days: [] }, active, D1, '2026-08-19')).toEqual({ ok: false, status: 400, error: 'not_sequence' })
    expect(planCursorAdvance(seq, active, 'nope', '2026-08-19')).toEqual({ ok: false, status: 400, error: 'invalid_program_day' })
  })
})
