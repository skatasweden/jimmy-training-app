/**
 * The row engine — THE way workout_exercises are written (create-with-rows, PUT rows, duplicate).
 * Validation is pure (validate.ts); this file adds the two DB-backed binds (G3 for body-carried
 * ids) and calls the atomic RPC:
 *   1. every exercise_id must be a LIVE exercise of the shared list (one query, count must match)
 *   2. every row id sent must be a row of THIS workout (unknown / foreign → 400 invalid_row_id)
 * then `workout_replace_rows` deletes the missing, upserts by id, inserts the new — one transaction.
 * The blocks (how each superset runs — blocks.ts) are written in the same call: they mean nothing
 * without their rows. Rows sent without blocks keep the ones whose letter is still there.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { keepLiveBlocks, normalizeBlocks, readBlocks, type WorkoutBlocks } from './blocks.js'
import { normalizeRows, type RowInput } from './validate.js'
import { refuse } from './prescription.js'
import { readWorkout } from './read.js'
import type { WorkoutDto } from './shared.js'

export type ReplaceRowsResult =
  | { ok: true; workout: WorkoutDto }
  | { ok: false; status: 400 | 404 | 500; error: string; message?: string }

/** null when every row's exercise is a live one of the shared list; else the refusal that names the rows whose exercise is not. */
export async function checkLiveExercises(supabase: SupabaseClient, rows: ReadonlyArray<{ exercise_id: string }>): Promise<{ ok: false; status: 400 | 500; error: string; message?: string } | null> {
  const unique = [...new Set(rows.map((r) => r.exercise_id))]
  if (unique.length === 0) return null
  const { data, error } = await supabase.from('exercises').select('id').in('id', unique).is('org_id', null).is('deleted_at', null)
  if (error) {
    console.error('[workout] exercise bind failed', error.message)
    return { ok: false, status: 500, error: 'rows_failed' }
  }
  const live = new Set((data ?? []).map((e) => e.id as string))
  const missing = rows.flatMap((r, i) => (live.has(r.exercise_id) ? [] : [`rows[${i}].exercise_id (${r.exercise_id})`]))
  if (missing.length === 0) return null
  return { ...refuse('invalid_exercise', missing.join(', '), 'not in the exercise list.'), status: 400 }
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
 * Validate + bind + write. `rowsBody` is the raw `rows` array from the client, `blocksBody` the raw
 * `blocks` object (undefined = keep what is there). Returns the fresh workout (rows re-read,
 * ordered). `allowIds=false` (create/duplicate) refuses any client id.
 */
export async function replaceWorkoutRows(
  supabase: SupabaseClient,
  orgId: string,
  workoutId: string,
  rowsBody: unknown,
  blocksBody: unknown = undefined,
  opts: { allowIds: boolean } = { allowIds: true },
): Promise<ReplaceRowsResult> {
  const v = normalizeRows(rowsBody)
  if (!v.ok) return { ...v, status: 400 }
  const rows: RowInput[] = v.value
  let blocks: WorkoutBlocks
  if (blocksBody === undefined) {
    const { data: current, error: bErr } = await supabase.from('workouts').select('blocks').eq('id', workoutId).eq('org_id', orgId).maybeSingle()
    if (bErr) {
      console.error('[workout] blocks read failed', bErr.message)
      return { ok: false, status: 500, error: 'rows_failed' }
    }
    blocks = keepLiveBlocks(readBlocks((current as { blocks?: unknown } | null)?.blocks), rows)
  } else {
    const b = normalizeBlocks(blocksBody, rows)
    if (!b.ok) return { ok: false, status: 400, error: b.error, message: b.message }
    blocks = b.value
  }

  const ids = rows.flatMap((r) => (r.id ? [r.id] : []))
  if (!opts.allowIds && ids.length > 0) return { ok: false, status: 400, error: 'invalid_row_id' }
  const dead = await checkLiveExercises(supabase, rows)
  if (dead) return dead
  if (!(await assertRowsOfWorkout(supabase, workoutId, ids))) return { ok: false, status: 400, error: 'invalid_row_id' }

  const { data, error } = await supabase.rpc('workout_replace_rows', { p_workout_id: workoutId, p_org_id: orgId, p_rows: rows, p_blocks: blocks })
  if (error) {
    console.error('[workout] replace rows failed', error.message)
    return { ok: false, status: 500, error: 'rows_failed' }
  }
  if (data !== true) return { ok: false, status: 404, error: 'not_found' }
  const workout = await readWorkout(supabase, orgId, workoutId)
  if (!workout) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, workout }
}
