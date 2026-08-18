/**
 * The row engine — THE way workout_exercises are written (create-with-rows, PUT rows, duplicate).
 * Validation is pure (validate.ts); this file adds the two DB-backed binds (G3 for body-carried
 * ids) and calls the atomic RPC:
 *   1. every exercise_id must be a LIVE exercise of THIS org (one query, count must match)
 *   2. every row id sent must be a row of THIS workout (unknown / foreign → 400 invalid_row_id)
 * then `workout_replace_rows` deletes the missing, upserts by id, inserts the new — one transaction.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeRows, type RowInput } from './validate.js'
import { readWorkout } from './read.js'
import type { WorkoutDto } from './shared.js'

export type ReplaceRowsResult =
  | { ok: true; workout: WorkoutDto }
  | { ok: false; status: 400 | 404 | 500; error: string }

/** True iff every id is a live exercise of `orgId`. Empty list is true (a workout may have no rows). */
export async function assertLiveOrgExercises(supabase: SupabaseClient, orgId: string, exerciseIds: string[]): Promise<boolean> {
  const unique = [...new Set(exerciseIds)]
  if (unique.length === 0) return true
  const { data, error } = await supabase.from('exercises').select('id').in('id', unique).eq('org_id', orgId).is('deleted_at', null)
  if (error || !data) {
    if (error) console.error('[workout] exercise bind failed', error.message)
    return false
  }
  return data.length === unique.length
}

/** True iff every id is a row of `workoutId`. Empty list is true. */
async function assertRowsOfWorkout(supabase: SupabaseClient, workoutId: string, rowIds: string[]): Promise<boolean> {
  if (rowIds.length === 0) return true
  const { data, error } = await supabase.from('workout_exercises').select('id').in('id', rowIds).eq('workout_id', workoutId)
  if (error || !data) {
    if (error) console.error('[workout] row bind failed', error.message)
    return false
  }
  return data.length === rowIds.length
}

/**
 * Validate + bind + write. `rowsBody` is the raw `rows` array from the client. Returns the fresh
 * workout (rows re-read, ordered). `allowIds=false` (create/duplicate) refuses any client id.
 */
export async function replaceWorkoutRows(
  supabase: SupabaseClient,
  orgId: string,
  workoutId: string,
  rowsBody: unknown,
  opts: { allowIds: boolean } = { allowIds: true },
): Promise<ReplaceRowsResult> {
  const v = normalizeRows(rowsBody)
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  const rows: RowInput[] = v.value

  const ids = rows.flatMap((r) => (r.id ? [r.id] : []))
  if (!opts.allowIds && ids.length > 0) return { ok: false, status: 400, error: 'invalid_row_id' }
  if (!(await assertLiveOrgExercises(supabase, orgId, rows.map((r) => r.exercise_id)))) return { ok: false, status: 400, error: 'invalid_exercise' }
  if (!(await assertRowsOfWorkout(supabase, workoutId, ids))) return { ok: false, status: 400, error: 'invalid_row_id' }

  const { data, error } = await supabase.rpc('workout_replace_rows', { p_workout_id: workoutId, p_org_id: orgId, p_rows: rows })
  if (error) {
    console.error('[workout] replace rows failed', error.message)
    return { ok: false, status: 500, error: 'rows_failed' }
  }
  if (data !== true) return { ok: false, status: 404, error: 'not_found' }
  const workout = await readWorkout(supabase, orgId, workoutId)
  if (!workout) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, workout }
}
