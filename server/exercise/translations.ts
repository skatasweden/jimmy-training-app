/**
 * An exercise in every language — THE engine for `exercises.translations` (every write path: the
 * in-app editor, /api/v1, MCP). `name` / `description` on the row are the Swedish original; a
 * translation is `{ name, description? }` under a language code. No list of languages lives here:
 * any code the app has a folder for can be written, and a reader falls back (chosen language →
 * English → Swedish) so nobody ever sees an empty name.
 *
 * Translations improve the ONE shared list for everybody, so any signed-in account may add or
 * correct one (renaming the original stays with the account that added the exercise).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { EXERCISE_COLUMNS, toExerciseDto, type ExerciseDto, type ExerciseRow } from './shared.js'
import { readExerciseRow } from './read.js'
import { EXERCISE_DESCRIPTION_MAX, EXERCISE_NAME_MAX } from './validate.js'

import {
  cleanTranslations, FALLBACK_LANGUAGE, isLanguageCode, MAX_TRANSLATIONS, nameIn, normalizeTranslation as normalizeAny,
  normalizeTranslationMap as normalizeAnyMap, ORIGINAL_LANGUAGE, type Translation, type Translations,
} from '../lib/translations.js'

export { cleanTranslations, FALLBACK_LANGUAGE, isLanguageCode, MAX_TRANSLATIONS, ORIGINAL_LANGUAGE }
export type ExerciseTranslation = Translation
export type ExerciseTranslations = Translations

const LIMITS = { nameMax: EXERCISE_NAME_MAX, descriptionMax: EXERCISE_DESCRIPTION_MAX, what: 'exercise', originalHint: 'PATCH the exercise' }

/** The name to show in `lang`: the translation → English → the original. Pure. */
export function exerciseNameIn(row: { name: string; translations?: unknown }, lang: string): string {
  return nameIn(row.name, row.translations, lang)
}

/** Sets / clears the English entry (the legacy `name_en` field on create/PATCH). Pure. */
export function withEnglishName(translations: unknown, nameEn: string | null): ExerciseTranslations {
  const t = cleanTranslations(translations)
  if (nameEn && nameEn.trim()) t.en = { ...t.en, name: nameEn.trim() }
  else delete t.en
  return t
}

export type TranslationResult =
  | { ok: true; exercise: ExerciseDto }
  | { ok: false; status: 400 | 404 | 500; error: string; message?: string }

export function normalizeTranslation(lang: string, body: unknown) {
  return normalizeAny(lang, body, LIMITS)
}

async function writeTranslations(supabase: SupabaseClient, exerciseId: string, translations: ExerciseTranslations): Promise<TranslationResult> {
  const { data, error } = await supabase
    .from('exercises')
    .update({ translations })
    .eq('id', exerciseId)
    .is('org_id', null)
    .is('deleted_at', null)
    .select(EXERCISE_COLUMNS)
    .maybeSingle()
  if (error) {
    console.error('[exercise] translation write failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, exercise: toExerciseDto(data as unknown as ExerciseRow) }
}

/** The whole `translations` object of an exercise's create / PATCH body. */
export function normalizeTranslationMap(raw: unknown) {
  return normalizeAnyMap(raw, LIMITS)
}

/** Adds or replaces the exercise in one language. */
export async function setExerciseTranslation(supabase: SupabaseClient, exerciseId: string, lang: string, body: unknown): Promise<TranslationResult> {
  const v = normalizeTranslation(lang, body)
  if (!v.ok) return { ok: false, status: 400, error: v.error, message: v.message }
  const row = await readExerciseRow(supabase, exerciseId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  const next = { ...cleanTranslations(row.translations), [lang]: v.value }
  if (Object.keys(next).length > MAX_TRANSLATIONS) return { ok: false, status: 400, error: 'too_many_translations', message: `At most ${MAX_TRANSLATIONS} languages per exercise.` }
  return writeTranslations(supabase, exerciseId, next)
}

/** Removes one language (the name then falls back to English / the original). */
export async function removeExerciseTranslation(supabase: SupabaseClient, exerciseId: string, lang: string): Promise<TranslationResult> {
  if (!isLanguageCode(lang) || lang === ORIGINAL_LANGUAGE) return { ok: false, status: 400, error: 'invalid_language', message: 'Use a language code other than sv, e.g. en or fi.' }
  const row = await readExerciseRow(supabase, exerciseId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  const t = cleanTranslations(row.translations)
  delete t[lang]
  return writeTranslations(supabase, exerciseId, t)
}

/** id → { sv: original, <lang>: name … } for every live exercise — the app's name lookup (small, cached). */
export async function listExerciseNames(supabase: SupabaseClient): Promise<Record<string, Record<string, string>> | null> {
  const { data, error } = await supabase.from('exercises').select('id, name, translations').is('org_id', null).is('deleted_at', null).limit(5000)
  if (error) {
    console.error('[exercise] names failed', error.message)
    return null
  }
  const out: Record<string, Record<string, string>> = {}
  for (const row of (data ?? []) as Array<{ id: string; name: string; translations: unknown }>) {
    const names: Record<string, string> = { [ORIGINAL_LANGUAGE]: row.name }
    for (const [lang, t] of Object.entries(cleanTranslations(row.translations))) names[lang] = t.name
    out[row.id] = names
  }
  return out
}
