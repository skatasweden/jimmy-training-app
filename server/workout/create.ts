/**
 * Create a workout — THE engine every write path uses (in-app now, duplicate, /api/v1 later).
 * Validation + slug in TS; org_id/created_by are set here, never from the body (G5). Optional
 * `rows` (and `blocks`, how each superset runs) go through the SAME row engine (rows.ts) after the workout row exists; if the rows fail
 * validation the workout is not created at all (rows are validated + bound BEFORE the insert).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { slugify, slugSuffix, SLUG_MAX } from '../lib/slug.js'
import { WORKOUT_COLUMNS, toWorkoutDto, type WorkoutDto, type WorkoutRowRecord } from './shared.js'
import { normalizeBlocks } from './blocks.js'
import { normalizeRows, normalizeWorkoutInput, WRITABLE_FIELDS } from './validate.js'
import { assertLiveExercises, replaceWorkoutRows } from './rows.js'

const UNIQUE_VIOLATION = '23505'

export type CreateWorkoutResult =
  | { ok: true; workout: WorkoutDto }
  | { ok: false; status: 400 | 500; error: string; message?: string }

export async function createWorkout(
  supabase: SupabaseClient,
  orgId: string,
  actorUserId: string | null,
  body: unknown,
): Promise<CreateWorkoutResult> {
  if (!body || typeof body !== 'object') return { ok: false, status: 400, error: 'invalid_body' }
  const b = body as Record<string, unknown>
  const v = normalizeWorkoutInput(pickAllowed(b, WRITABLE_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }

  // Rows are optional on create; validate + bind them BEFORE inserting the workout so a bad
  // payload never leaves an empty workout behind. Client ids are refused (nothing exists yet).
  const rowsBody = b.rows === undefined || b.rows === null ? [] : b.rows
  const rows = normalizeRows(rowsBody)
  if (!rows.ok) return { ok: false, status: 400, error: rows.error }
  const blocks = normalizeBlocks(b.blocks, rows.value)
  if (!blocks.ok) return { ok: false, status: 400, error: blocks.error, message: blocks.message }
  if (rows.value.some((r) => r.id)) return { ok: false, status: 400, error: 'invalid_row_id' }
  if (!(await assertLiveExercises(supabase, rows.value.map((r) => r.exercise_id)))) return { ok: false, status: 400, error: 'invalid_exercise' }

  const base = slugify(v.value.name, 'workout')
  let created: WorkoutRowRecord | null = null
  for (let attempt = 0; attempt < 4 && !created; attempt++) {
    const slug = attempt === 0 ? base : `${base.slice(0, SLUG_MAX - 5)}-${slugSuffix()}`
    const { data, error } = await supabase
      .from('workouts')
      .insert({ ...v.value, slug, org_id: orgId, created_by: actorUserId })
      .select(WORKOUT_COLUMNS)
      .single()
    if (!error && data) created = data as unknown as WorkoutRowRecord
    else if (error && error.code !== UNIQUE_VIOLATION) {
      console.error('[workout] create failed', error.message)
      return { ok: false, status: 500, error: 'create_failed' }
    }
  }
  if (!created) return { ok: false, status: 500, error: 'slug_conflict' }
  if (rows.value.length === 0) return { ok: true, workout: toWorkoutDto({ ...created, rows: [] }) }

  const r = await replaceWorkoutRows(supabase, orgId, created.id, rowsBody, blocks.value, { allowIds: false })
  if (!r.ok) {
    // Validation already passed above, so this is a DB failure: do not leave a half-made workout.
    await supabase.from('workouts').delete().eq('id', created.id).eq('org_id', orgId)
    return { ok: false, status: r.status === 404 ? 500 : r.status, error: r.error, ...(r.message ? { message: r.message } : {}) }
  }
  return { ok: true, workout: r.workout }
}
