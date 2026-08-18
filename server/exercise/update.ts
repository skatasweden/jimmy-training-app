/**
 * Update + soft-delete an exercise. G5: the body is copied through WRITABLE_FIELDS (positive
 * allow-list) and validated by the SAME normaliser as create; org_id / slug / media / is_global /
 * code / created_by / deleted_at can never be written here. Slug is stable after create (a rename
 * does not move the URL of an exercise — the slug is an identifier, the name is display).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { EXERCISE_COLUMNS, toExerciseDto, type ExerciseDto, type ExerciseRow } from './shared.js'
import { normalizeExercisePatch, WRITABLE_FIELDS } from './validate.js'

export type UpdateExerciseResult =
  | { ok: true; exercise: ExerciseDto }
  | { ok: false; status: 400 | 404 | 500; error: string }

export async function updateExercise(
  supabase: SupabaseClient,
  orgId: string,
  exerciseId: string,
  body: unknown,
): Promise<UpdateExerciseResult> {
  if (!body || typeof body !== 'object') return { ok: false, status: 400, error: 'invalid_body' }
  const v = normalizeExercisePatch(pickAllowed(body as Record<string, unknown>, WRITABLE_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }

  const { data, error } = await supabase
    .from('exercises')
    .update(v.value)
    .eq('id', exerciseId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .select(EXERCISE_COLUMNS)
    .maybeSingle()
  if (error) {
    console.error('[exercise] update failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, exercise: toExerciseDto(data as unknown as ExerciseRow) }
}

export type DeleteExerciseResult = { ok: true } | { ok: false; status: 404 | 500; error: string }

/** Soft delete: sets deleted_at, keeps the row + media (history may reference it — slice 7). Idempotent-safe: an already-deleted id answers 404 like a foreign one. */
export async function softDeleteExercise(supabase: SupabaseClient, orgId: string, exerciseId: string): Promise<DeleteExerciseResult> {
  const { data, error } = await supabase
    .from('exercises')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', exerciseId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .select('id')
    .maybeSingle()
  if (error) {
    console.error('[exercise] delete failed', error.message)
    return { ok: false, status: 500, error: 'delete_failed' }
  }
  if (!data) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true }
}
