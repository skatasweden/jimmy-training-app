/**
 * Update + soft-delete a workout's meta. G5: the body is copied through WRITABLE_FIELDS and
 * validated by the SAME normaliser as create; org_id / slug / created_by / deleted_at can never
 * be written here. Slug is stable after create. Rows are NOT touched here — rows.ts owns them.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { readWorkout } from './read.js'
import type { WorkoutDto } from './shared.js'
import { normalizeWorkoutPatch, WRITABLE_FIELDS } from './validate.js'

export type UpdateWorkoutResult =
  | { ok: true; workout: WorkoutDto }
  | { ok: false; status: 400 | 404 | 500; error: string }

export async function updateWorkout(supabase: SupabaseClient, orgId: string, workoutId: string, body: unknown): Promise<UpdateWorkoutResult> {
  if (!body || typeof body !== 'object') return { ok: false, status: 400, error: 'invalid_body' }
  const v = normalizeWorkoutPatch(pickAllowed(body as Record<string, unknown>, WRITABLE_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }

  const { data, error } = await supabase
    .from('workouts')
    .update(v.value)
    .eq('id', workoutId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .select('id')
    .maybeSingle()
  if (error) {
    console.error('[workout] update failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 404, error: 'not_found' }
  const workout = await readWorkout(supabase, orgId, workoutId)
  if (!workout) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, workout }
}

export type DeleteWorkoutResult = { ok: true } | { ok: false; status: 404 | 500; error: string }

/** Soft delete: sets deleted_at, keeps the row + its rows (programs/history may reference it). An already-deleted id answers 404 like a foreign one. */
export async function softDeleteWorkout(supabase: SupabaseClient, orgId: string, workoutId: string): Promise<DeleteWorkoutResult> {
  const { data, error } = await supabase
    .from('workouts')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', workoutId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .select('id')
    .maybeSingle()
  if (error) {
    console.error('[workout] delete failed', error.message)
    return { ok: false, status: 500, error: 'delete_failed' }
  }
  if (!data) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true }
}
