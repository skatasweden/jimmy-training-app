/**
 * The D6 copy rules — pure: given a snapshot row and the athlete's verdict, the set_log rows to
 * write (one per prescribed set for done/skipped, one per actual set for adjusted).
 *
 *   done     → actual = prescribed: reps ← reps | reps_range.min; weight_kg ← load.value only when
 *              load.kind = 'kg'; time_s / distance_m copied; rpe ← set.rpe | rpe-load value;
 *              rir ← set.rir | rir-load value; everything else NULL (a % load has no kg until §6
 *              reference values exist).
 *   adjusted → the athlete's sets as given; log i carries prescribed = plan.sets[i] (extra sets →
 *              prescribed null); the note on every row of the exercise.
 *   skipped  → one row per prescribed set, actuals NULL, optional note.
 *
 * And the per-set rule (mergeSetLog): ONE set is logged at a time — the prescribed values with the
 * athlete's changes on top. A set that ends up exactly as prescribed is `done`, anything else
 * `adjusted`, a skipped set `skipped` with NULL actuals. The other sets of the row are untouched.
 */
import type { SetTarget } from '../workout/prescription.js'
import type { SnapshotRow } from './snapshot.js'
import type { ActualSet, Outcome, SetInput, VerdictInput } from './validate.js'

/** One row as sent to the RPC session_replace_row_logs (jsonb). */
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

/** The "done" actuals of one prescribed set (D6). */
export function actualsFromPrescribed(s: SetTarget): ActualSet {
  const load = s.load ?? { kind: 'free' as const }
  return {
    reps: s.reps ?? s.reps_range?.min ?? null,
    weight_kg: load.kind === 'kg' && typeof load.value === 'number' ? load.value : null,
    time_s: s.time_s ?? null,
    distance_m: s.distance_m ?? null,
    rpe: s.rpe ?? (load.kind === 'rpe' && typeof load.value === 'number' ? load.value : null),
    rir: s.rir ?? (load.kind === 'rir' && typeof load.value === 'number' ? load.value : null),
  }
}

export function logsForVerdict(row: SnapshotRow, verdict: VerdictInput): SetLogWrite[] {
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
    ...(verdict.outcome === 'done' && p ? actualsFromPrescribed(p) : EMPTY),
    prescribed: p,
  }))
}

const ACTUAL_KEYS = ['reps', 'weight_kg', 'time_s', 'distance_m', 'rpe', 'rir'] as const

function sameActuals(a: ActualSet, b: ActualSet): boolean {
  return ACTUAL_KEYS.every((k) => a[k] === b[k])
}

/** The write row for ONE logged set of a snapshot row. */
export function logForSet(row: SnapshotRow, setNumber: number, input: SetInput): SetLogWrite {
  const planned = Array.isArray(row.prescription?.sets) ? row.prescription.sets : []
  const prescribed = planned[setNumber - 1] ?? null
  const base = { exercise_id: row.exercise_id, workout_exercise_id: row.workout_exercise_id ?? null, set_number: setNumber, adjustment_note: null, prescribed }
  if (input.skipped) return { ...base, outcome: 'skipped', ...EMPTY }
  const asPrescribed = prescribed ? actualsFromPrescribed(prescribed) : EMPTY
  const actual: ActualSet = { ...asPrescribed, ...input.patch }
  return { ...base, outcome: prescribed && sameActuals(actual, asPrescribed) ? 'done' : 'adjusted', ...actual }
}

/** The row's logs with ONE set written (replaced when it was already logged) or — `next` null — removed. Ordered by set number. */
export function mergeSetLog(existing: SetLogWrite[], setNumber: number, next: SetLogWrite | null): SetLogWrite[] {
  const others = existing.filter((l) => l.set_number !== setNumber)
  return (next ? [...others, next] : others).sort((a, b) => a.set_number - b.set_number)
}
