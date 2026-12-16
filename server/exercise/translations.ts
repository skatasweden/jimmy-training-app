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

export type ExerciseTranslation = { name: string; description?: string }
export type ExerciseTranslations = Record<string, ExerciseTranslation>

/** The language of the row's own name/description. */
export const ORIGINAL_LANGUAGE = 'sv'
/** Where a missing translation falls back to, before the original. */
export const FALLBACK_LANGUAGE = 'en'

const LANGUAGE_CODE = /^[a-z]{2,3}$/
/** More languages than any real list — a cap so one exercise cannot grow without end. */
export const MAX_TRANSLATIONS = 30

export function isLanguageCode(v: unknown): v is string {
  return typeof v === 'string' && LANGUAGE_CODE.test(v)
}

/** Only well-formed entries survive (the jsonb is trusted, but never blindly). */
export function cleanTranslations(raw: unknown): ExerciseTranslations {
  const out: ExerciseTranslations = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [lang, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!isLanguageCode(lang) || !entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    if (typeof e.name !== 'string' || !e.name.trim()) continue
    out[lang] = typeof e.description === 'string' && e.description.trim() ? { name: e.name, description: e.description } : { name: e.name }
  }
  return out
}

/** The name to show in `lang`: the translation → English → the original. Pure. */
export function exerciseNameIn(row: { name: string; translations?: unknown }, lang: string): string {
  if (lang === ORIGINAL_LANGUAGE) return row.name
  const t = cleanTranslations(row.translations)
  return t[lang]?.name ?? t[FALLBACK_LANGUAGE]?.name ?? row.name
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

export function normalizeTranslation(lang: string, body: unknown):
  | { ok: true; value: ExerciseTranslation }
  | { ok: false; error: string; message: string } {
  if (!isLanguageCode(lang)) return { ok: false, error: 'invalid_language', message: 'Use a two- or three-letter language code, e.g. en or fi.' }
  if (lang === ORIGINAL_LANGUAGE) return { ok: false, error: 'original_language', message: 'Swedish is the original: change the exercise\'s name instead (PATCH the exercise).' }
  if (!body || typeof body !== 'object') return { ok: false, error: 'invalid_body', message: 'Send { "name": "…", "description"?: "…" }.' }
  const b = body as Record<string, unknown>
  const name = typeof b.name === 'string' ? b.name.trim() : ''
  if (!name || name.length > EXERCISE_NAME_MAX) return { ok: false, error: 'invalid_name', message: `name is required, at most ${EXERCISE_NAME_MAX} characters.` }
  if (b.description !== undefined && b.description !== null && typeof b.description !== 'string') {
    return { ok: false, error: 'invalid_description', message: 'description must be text.' }
  }
  const description = typeof b.description === 'string' ? b.description.trim() : ''
  if (description.length > EXERCISE_DESCRIPTION_MAX) return { ok: false, error: 'invalid_description', message: `description is at most ${EXERCISE_DESCRIPTION_MAX} characters.` }
  return { ok: true, value: description ? { name, description } : { name } }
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

/**
 * The whole `translations` object of a create / PATCH body (the owner's editor sends every
 * language at once): { "<code>": { name, description? } }. An entry with an empty name is dropped
 * (= that language removed).
 */
export function normalizeTranslationMap(raw: unknown): { ok: true; value: ExerciseTranslations } | { ok: false; error: string; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'invalid_translations', message: 'translations is an object: { "en": { "name": "…" }, "fi": { … } }.' }
  const out: ExerciseTranslations = {}
  for (const [lang, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (entry && typeof entry === 'object' && typeof (entry as { name?: unknown }).name === 'string' && !(entry as { name: string }).name.trim()) continue
    const v = normalizeTranslation(lang, entry)
    if (!v.ok) return v
    out[lang] = v.value
  }
  if (Object.keys(out).length > MAX_TRANSLATIONS) return { ok: false, error: 'too_many_translations', message: `At most ${MAX_TRANSLATIONS} languages per exercise.` }
  return { ok: true, value: out }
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
