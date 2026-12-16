/**
 * Add an exercise to the ONE shared list — THE engine every write path uses (in-app, /api/v1).
 *
 * Names are unique in the list (case-insensitive), so this is get-or-create: asking for a name
 * that already exists answers the EXISTING exercise (`created: false`) and changes nothing. That
 * is the point of a shared list — "Knäböj" is one row everybody logs against, whoever typed it
 * first (spec 2026-11-22 §4.4). Validation + slug in TS; org_id/created_by are never from the body.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { slugify, slugSuffix, SLUG_MAX } from '../lib/slug.js'
import { EXERCISE_COLUMNS, toExerciseDto, type ExerciseDto, type ExerciseRow } from './shared.js'
import { normalizeExerciseInput, WRITABLE_FIELDS, withoutNameEn } from './validate.js'
import { normalizeTranslationMap, withEnglishName } from './translations.js'

const UNIQUE_VIOLATION = '23505'

export type CreateExerciseResult =
  | { ok: true; exercise: ExerciseDto; created: boolean }
  | { ok: false; status: 400 | 500; error: string }

/** The live shared exercise with this name (case-insensitive, trimmed), or null. undefined on a DB error. */
export async function findExerciseByName(supabase: SupabaseClient, name: string): Promise<ExerciseRow | null | undefined> {
  // ilike without wildcards = case-insensitive equality; escape the pattern characters in the name.
  const exact = name.trim().replace(/[\\%_]/g, (ch) => `\\${ch}`)
  const { data, error } = await supabase.from('exercises').select(EXERCISE_COLUMNS).is('org_id', null).is('deleted_at', null).ilike('name', exact).limit(1)
  if (error) {
    console.error('[exercise] name lookup failed', error.message)
    return undefined
  }
  return ((data ?? []) as unknown as ExerciseRow[])[0] ?? null
}

export async function createExercise(
  supabase: SupabaseClient,
  actorUserId: string | null,
  body: unknown,
): Promise<CreateExerciseResult> {
  if (!body || typeof body !== 'object') return { ok: false, status: 400, error: 'invalid_body' }
  const picked = pickAllowed(body as Record<string, unknown>, WRITABLE_FIELDS)
  const v = normalizeExerciseInput(picked)
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  let translations = withEnglishName({}, v.value.name_en)
  if (picked.translations !== undefined) {
    const tr = normalizeTranslationMap(picked.translations)
    if (!tr.ok) return { ok: false, status: 400, error: tr.error }
    translations = v.value.name_en ? { ...tr.value, en: { ...tr.value.en, name: v.value.name_en } } : tr.value
  }

  const existing = await findExerciseByName(supabase, v.value.name)
  if (existing === undefined) return { ok: false, status: 500, error: 'create_failed' }
  if (existing) return { ok: true, exercise: toExerciseDto(existing), created: false }

  const base = slugify(v.value.name, 'exercise')
  for (let attempt = 0; attempt < 4; attempt++) {
    const slug = attempt === 0 ? base : `${base.slice(0, SLUG_MAX - 5)}-${slugSuffix()}`
    const { data, error } = await supabase
      .from('exercises')
      .insert({
        ...withoutNameEn(v.value),
        translations,
        slug,
        org_id: null,
        is_global: true,
        created_by: actorUserId,
        media: {},
      })
      .select(EXERCISE_COLUMNS)
      .single()
    if (!error && data) return { ok: true, exercise: toExerciseDto(data as unknown as ExerciseRow), created: true }
    if (error && error.code !== UNIQUE_VIOLATION) {
      console.error('[exercise] create failed', error.message)
      return { ok: false, status: 500, error: 'create_failed' }
    }
    // A unique violation is either the slug (retry with a suffix) or somebody adding the same
    // name a moment ago — in which case that row is the answer.
    const raced = await findExerciseByName(supabase, v.value.name)
    if (raced) return { ok: true, exercise: toExerciseDto(raced), created: false }
  }
  return { ok: false, status: 500, error: 'slug_conflict' }
}
