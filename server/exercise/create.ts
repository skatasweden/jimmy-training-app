/**
 * Create an exercise — THE engine every write path uses (in-app now, /api/v1 later).
 * Validation + slug in TS; org_id/created_by are set here, never from the body (G5).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { slugify, slugSuffix, SLUG_MAX } from '../lib/slug.js'
import { EXERCISE_COLUMNS, toExerciseDto, type ExerciseDto, type ExerciseRow } from './shared.js'
import { normalizeExerciseInput, WRITABLE_FIELDS } from './validate.js'

const UNIQUE_VIOLATION = '23505'

export type CreateExerciseResult =
  | { ok: true; exercise: ExerciseDto }
  | { ok: false; status: 400 | 500; error: string }

export async function createExercise(
  supabase: SupabaseClient,
  orgId: string,
  actorUserId: string | null,
  body: unknown,
): Promise<CreateExerciseResult> {
  if (!body || typeof body !== 'object') return { ok: false, status: 400, error: 'invalid_body' }
  const v = normalizeExerciseInput(pickAllowed(body as Record<string, unknown>, WRITABLE_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  const base = slugify(v.value.name, 'exercise')
  for (let attempt = 0; attempt < 4; attempt++) {
    const slug = attempt === 0 ? base : `${base.slice(0, SLUG_MAX - 5)}-${slugSuffix()}`
    const { data, error } = await supabase
      .from('exercises')
      .insert({
        ...v.value,
        slug,
        org_id: orgId,
        is_global: false,
        created_by: actorUserId,
        media: {},
      })
      .select(EXERCISE_COLUMNS)
      .single()
    if (!error && data) return { ok: true, exercise: toExerciseDto(data as unknown as ExerciseRow) }
    if (error && error.code !== UNIQUE_VIOLATION) {
      console.error('[exercise] create failed', error.message)
      return { ok: false, status: 500, error: 'create_failed' }
    }
  }
  return { ok: false, status: 500, error: 'slug_conflict' }
}
