/**
 * The D6 copy rules — pure: given a snapshot row and the athlete's verdict, the set_log rows to
 * write (one per prescribed set for done/skipped, one per actual set for adjusted).
 *
 *   done     → actual = prescribed: reps ← reps | reps_range.min; weight_kg ← load.value when
 *              load.kind = 'kg', or — for a percent_rm / percent_top_set load — the kilos the coach
 *              script resolved for THIS person (`guideKg`, server/coach/guide.ts; NULL when the
 *              person has no 1RM for the exercise); time_s / distance_m copied; rpe ← set.rpe |
 *              rpe-load value; rir ← set.rir | rir-load value; everything else NULL.
 *   adjusted → the athlete's sets as given; log i carries prescribed = plan.sets[i] (extra sets →
 *              prescribed null); the note on every row of the exercise.
 *   skipped  → one row per prescribed set, actuals NULL, optional note.
 *
 * And the per-set rule (logForSet): ONE set is logged at a time — the prescribed values with the
 * athlete's changes on top. A set that stays inside the plan (deviatesFromPlan) is `done`, anything
 * else `adjusted`, a skipped set `skipped` with NULL actuals. The other sets of the row are untouched.
 */
import type { SetTarget } from '../workout/prescription.js'
import type { SnapshotRow } from './snapshot.js'
import type { ActualSet, Outcome, SetInput, VerdictInput } from './validate.js'

/** One row as sent to the RPCs session_replace_row_logs / session_write_set_log (jsonb). */
export interface SetLogWrite {
  exercise_id: string
  workout_exercise_id: string | null
  set_number: number
  outcome: Outcome
  reps: number | null
  weight_kg: number | null
  time_s: number | null
  distance_m: number | null
  rpe: number | null
  rir: number | null
  adjustment_note: string | null
  prescribed: SetTarget | null
}

const EMPTY: ActualSet = { reps: null, weight_kg: null, time_s: null, distance_m: null, rpe: null, rir: null }

/** The kilos the coach script resolved for a set of the row (1-based set number), or null. */
export type GuideKg = (setNumber: number) => number | null

const NO_GUIDE: GuideKg = () => null

/**
 * The "done" actuals of one prescribed set (D6). `guideKg` = the kilos the coach script resolved
 * for a % load (percent_rm / percent_top_set) — "done as prescribed" then logs those kilos.
 */
export function actualsFromPrescribed(s: SetTarget, guideKg: number | null = null): ActualSet {
  const load = s.load ?? { kind: 'free' as const }
  const relative = load.kind === 'percent_rm' || load.kind === 'percent_top_set'
  return {
    reps: s.reps ?? s.reps_range?.min ?? null,
    weight_kg: load.kind === 'kg' && typeof load.value === 'number' ? load.value : relative ? guideKg : null,
    time_s: s.time_s ?? null,
    distance_m: s.distance_m ?? null,
    rpe: s.rpe ?? (load.kind === 'rpe' && typeof load.value === 'number' ? load.value : null),
    rir: s.rir ?? (load.kind === 'rir' && typeof load.value === 'number' ? load.value : null),
  }
}

export function logsForVerdict(row: SnapshotRow, verdict: VerdictInput, guideKg: GuideKg = NO_GUIDE): SetLogWrite[] {
  const planned = Array.isArray(row.prescription?.sets) ? row.prescription.sets : []
  const base = { exercise_id: row.exercise_id, workout_exercise_id: row.workout_exercise_id ?? null, adjustment_note: verdict.adjustment_note }
  if (verdict.outcome === 'adjusted') {
    return (verdict.sets ?? []).map((a, i) => ({ ...base, set_number: i + 1, outcome: 'adjusted' as const, ...a, prescribed: planned[i] ?? null }))
  }
  // done / skipped: one row per prescribed set (a plan with no sets logs a single row so the verdict is recorded)
  const sets = planned.length > 0 ? planned : [null]
  return sets.map((p, i) => ({
    ...base,
    set_number: i + 1,
    outcome: verdict.outcome,
    ...(verdict.outcome === 'done' && p ? actualsFromPrescribed(p, guideKg(i + 1)) : EMPTY),
    prescribed: p,
  }))
}

/**
 * Did the athlete do something else than the plan? Only what the plan states can be deviated
 * from: reps outside the prescribed number (or range), another time / distance, other kilos than a
 * `kg` load, another RPE / RIR than the prescribed one. Logging kilos against a % load (the
 * resolved ones or any other), or an RPE where none was prescribed, adds information — it is not
 * an adjustment.
 */
export function deviatesFromPlan(actual: ActualSet, prescribed: SetTarget): boolean {
  const plan = actualsFromPrescribed(prescribed)
  if (prescribed.reps_range) {
    if (actual.reps === null || actual.reps < prescribed.reps_range.min || actual.reps > prescribed.reps_range.max) return true
  } else if (plan.reps !== null && actual.reps !== plan.reps) return true
  if (plan.time_s !== null && actual.time_s !== plan.time_s) return true
  if (plan.distance_m !== null && actual.distance_m !== plan.distance_m) return true
  if (plan.weight_kg !== null && actual.weight_kg !== plan.weight_kg) return true
  if (plan.rpe !== null && actual.rpe !== plan.rpe) return true
  if (plan.rir !== null && actual.rir !== plan.rir) return true
  return false
}

/** The write row for ONE logged set of a snapshot row. */
export function logForSet(row: SnapshotRow, setNumber: number, input: SetInput, guideKg: GuideKg = NO_GUIDE): SetLogWrite {
  const planned = Array.isArray(row.prescription?.sets) ? row.prescription.sets : []
  const prescribed = planned[setNumber - 1] ?? null
  const base = { exercise_id: row.exercise_id, workout_exercise_id: row.workout_exercise_id ?? null, set_number: setNumber, adjustment_note: null, prescribed }
  if (input.skipped) return { ...base, outcome: 'skipped', ...EMPTY }
  const asPrescribed = prescribed ? actualsFromPrescribed(prescribed, guideKg(setNumber)) : EMPTY
  const actual: ActualSet = { ...asPrescribed, ...input.patch }
  return { ...base, outcome: prescribed && !deviatesFromPlan(actual, prescribed) ? 'done' : 'adjusted', ...actual }
}

/**
 * A set beyond the plan that says nothing: no prescription to copy and no reps, kilos, time or
 * distance (also a "skipped" extra set — there was nothing to skip). Never stored: it would count
 * as a logged set and hide a mistaken set number.
 */
export function isEmptyExtraSet(log: SetLogWrite): boolean {
  return log.prescribed === null && log.reps === null && log.weight_kg === null && log.time_s === null && log.distance_m === null
}
