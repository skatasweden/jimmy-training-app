import { describe, it, expect } from 'vitest'
import { buildCoachScript } from '../../server/coach/script'
import { actualsFromPrescribed, deviatesFromPlan, logForSet, logsForVerdict } from '../../server/session/derive'
import { sessionCoachScript } from '../../server/session/shared'
import { buildSnapshot, readSnapshot } from '../../server/session/snapshot'
import type { WorkoutDto } from '../../server/workout/shared'

const SQUAT = 'ex-squat'
const pct = (reps: number, value: number) => ({ reps, load: { kind: 'percent_rm', value } })

/** server/session — the snapshot freezes the abilities; "done as prescribed" logs the resolved kilos. */
describe('sessions and abilities', () => {
  const snapRow = (sets: unknown[]) => ({ position: 0, workout_exercise_id: 'we', exercise_id: SQUAT, exercise: { id: SQUAT, name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat' }, superset_group: null, prescription: { sets } as never })

  it('buildSnapshot carries the abilities; a snapshot from before abilities reads as null and plays without personal numbers', () => {
    const workout = { id: 'w', org_id: 'o', slug: 'w', name: 'W', description: null, est_duration_min: null, tags: [], cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '', coach: buildCoachScript([]),
      rows: [{ id: 'we', position: 0, exercise_id: SQUAT, superset_group: null, prescription: { sets: [pct(5, 80)] }, exercise: { id: SQUAT, name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat', deleted: false } }] } as unknown as WorkoutDto
    const frozen = buildSnapshot(workout, null, null, null, { one_rm_kg: { [SQUAT]: { value: 120, source: 'entered' } } })
    expect(frozen.abilities).toEqual({ one_rm_kg: { [SQUAT]: { value: 120, source: 'entered' } } })
    expect(buildSnapshot(workout, null, null).abilities).toBeNull()
    const stored = readSnapshot(JSON.parse(JSON.stringify(frozen)))
    expect(sessionCoachScript(stored, []).steps[0].guide?.kg).toBe(95)
    const old = readSnapshot({ workout: frozen.workout, rows: frozen.rows, day: null, program: null })
    expect(old.abilities).toBeNull()
    expect(sessionCoachScript(old, []).steps[0].guide).toBeNull()
    expect(readSnapshot({ rows: [], abilities: 'x' }).abilities).toBeNull()
  })

  it('the session script follows the logged top set for percent_top_set', () => {
    const snapshot = readSnapshot({ rows: [snapRow([{ reps: 3, load: { kind: 'rpe', value: 8 } }, { reps: 8, load: { kind: 'percent_top_set', value: 90 } }])], abilities: {} })
    expect(sessionCoachScript(snapshot, []).steps[1].guide).toBeNull()
    const lifted = sessionCoachScript(snapshot, [{ position: 0, exercise_id: SQUAT, set_number: 1, outcome: 'done', weight_kg: 100 }])
    expect(lifted.steps[1].guide).toMatchObject({ kg: 90, from: { top_set_kg: { value: 100, source: 'logged' } } })
  })

  it('done as prescribed logs the resolved kilos for percent_rm / percent_top_set — and only for those', () => {
    expect(actualsFromPrescribed(pct(5, 80) as never, 95)).toMatchObject({ reps: 5, weight_kg: 95 })
    expect(actualsFromPrescribed(pct(5, 80) as never)).toMatchObject({ reps: 5, weight_kg: null })
    expect(actualsFromPrescribed({ reps: 8, load: { kind: 'percent_top_set', value: 90 } }, 90)).toMatchObject({ weight_kg: 90 })
    expect(actualsFromPrescribed({ reps: 5, load: { kind: 'kg', value: 80 } }, 95)).toMatchObject({ weight_kg: 80 })
    expect(actualsFromPrescribed({ reps: 5, load: { kind: 'rpe', value: 8 } }, 95)).toMatchObject({ weight_kg: null })

    const r = snapRow([pct(5, 80), pct(5, 85)])
    const kgOf = (n: number) => [95, 102.5][n - 1] ?? null
    expect(logForSet(r, 1, { skipped: false, patch: {} }, kgOf)).toMatchObject({ outcome: 'done', reps: 5, weight_kg: 95 })
    expect(logForSet(r, 2, { skipped: false, patch: {} }, kgOf)).toMatchObject({ outcome: 'done', reps: 5, weight_kg: 102.5 })
    // other kilos against a % load are still not a deviation
    expect(logForSet(r, 1, { skipped: false, patch: { weight_kg: 100 } }, kgOf)).toMatchObject({ outcome: 'done', weight_kg: 100 })
    expect(deviatesFromPlan({ reps: 5, weight_kg: 60, time_s: null, distance_m: null, calories: null, rpe: null, rir: null }, pct(5, 80) as never)).toBe(false)
    // without a 1RM the set is logged without kilos, as before
    expect(logForSet(r, 1, { skipped: false, patch: {} })).toMatchObject({ outcome: 'done', weight_kg: null })
    expect(logsForVerdict(r, { outcome: 'done', sets: null, adjustment_note: null }, kgOf).map((l) => [l.set_number, l.outcome, l.weight_kg])).toEqual([[1, 'done', 95], [2, 'done', 102.5]])
    expect(logsForVerdict(r, { outcome: 'skipped', sets: null, adjustment_note: null }, kgOf).map((l) => l.weight_kg)).toEqual([null, null])
  })
})
