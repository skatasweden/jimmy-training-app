/**
 * Update + soft-delete an exercise of the shared list. The body is copied through WRITABLE_FIELDS
 * and validated by the SAME normaliser as create; org_id / slug / media / is_global / code /
 * created_by / deleted_at can never be written here. The slug is stable after create.
 *
 * Three rules protect everybody else who uses the exercise (spec 2026-11-22 §4.4):
 *   - only the account that added it may change or delete it → 403 not_your_exercise
 *   - a rename may not take another exercise's name → 409 exercise_exists
 *   - an exercise used by any workout cannot be deleted → 409 exercise_in_use
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { canEditExercise, EXERCISE_COLUMNS, toExerciseDto, type ExerciseDto, type ExerciseRow } from './shared.js'
import { readExerciseRow } from './read.js'
import { normalizeExercisePatch, WRITABLE_FIELDS, withoutNameEn, type ExerciseInput } from './validate.js'
import { normalizeTranslationMap, withEnglishName, type ExerciseTranslations } from './translations.js'

const UNIQUE_VIOLATION = '23505'

export type UpdateExerciseResult =
  | { ok: true; exercise: ExerciseDto }
  | { ok: false; status: 400 | 403 | 404 | 409 | 500; error: string }

export async function updateExercise(
  supabase: SupabaseClient,
  exerciseId: string,
  actorUserId: string | null,
  body: unknown,
): Promise<UpdateExerciseResult> {
  if (!body || typeof body !== 'object') return { ok: false, status: 400, error: 'invalid_body' }
  const picked = pickAllowed(body as Record<string, unknown>, WRITABLE_FIELDS)
  let newTranslations: ExerciseTranslations | undefined
  if (picked.translations !== undefined) {
    const tr = normalizeTranslationMap(picked.translations)
    if (!tr.ok) return { ok: false, status: 400, error: tr.error }
    newTranslations = tr.value
    delete picked.translations
  }
  const parsed = normalizeExercisePatch(picked)
  // a body with only `translations` is a valid change on its own
  const v = !parsed.ok && parsed.error === 'no_valid_fields' && newTranslations ? { ok: true as const, value: {} } : parsed
  if (!v.ok) return { ok: false, status: 400, error: v.error }

  const current = await readExerciseRow(supabase, exerciseId)
  if (!current) return { ok: false, status: 404, error: 'not_found' }
  if (!canEditExercise(current, actorUserId)) return { ok: false, status: 403, error: 'not_your_exercise' }

  const { data, error } = await supabase
    .from('exercises')
    .update(writeOf(v.value, current.translations, newTranslations))
    .eq('id', exerciseId)
    .is('org_id', null)
    .is('deleted_at', null)
    .select(EXERCISE_COLUMNS)
    .maybeSingle()
  if (error) {
    if (error.code === UNIQUE_VIOLATION) return { ok: false, status: 409, error: 'exercise_exists' }
    console.error('[exercise] update failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, exercise: toExerciseDto(data as unknown as ExerciseRow) }
}

export type DeleteExerciseResult = { ok: true } | { ok: false; status: 403 | 404 | 409 | 500; error: string }

/** Soft delete: sets deleted_at, keeps the row + media (logged history may reference it). Refused while any workout uses the exercise. An already-deleted id answers 404. */
export async function softDeleteExercise(supabase: SupabaseClient, exerciseId: string, actorUserId: string | null): Promise<DeleteExerciseResult> {
  const current = await readExerciseRow(supabase, exerciseId)
  if (!current) return { ok: false, status: 404, error: 'not_found' }
  if (!canEditExercise(current, actorUserId)) return { ok: false, status: 403, error: 'not_your_exercise' }

  const { count, error: useErr } = await supabase.from('workout_exercises').select('id', { count: 'exact', head: true }).eq('exercise_id', exerciseId)
  if (useErr) {
    console.error('[exercise] usage check failed', useErr.message)
    return { ok: false, status: 500, error: 'delete_failed' }
  }
  if ((count ?? 0) > 0) return { ok: false, status: 409, error: 'exercise_in_use' }

  const { data, error } = await supabase
    .from('exercises')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', exerciseId)
    .is('org_id', null)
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

/** The row update: name_en and translations both land in the translations column. */
function writeOf(patch: Partial<ExerciseInput>, current: unknown, replaced: ExerciseTranslations | undefined): Record<string, unknown> {
  const hasEn = 'name_en' in patch
  if (!hasEn && !replaced) return patch
  const base = replaced ?? current
  return { ...withoutNameEn(patch), translations: hasEn ? withEnglishName(base, patch.name_en ?? null) : base }
}
