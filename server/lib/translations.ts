/**
 * Text in every language — the ONE shape and validation for every translatable thing a person
 * writes: an exercise, a workout, a program and a program day (2026-12-16). The row's own text
 * (`name` / `description`, a day's `label`) is the original, written in Swedish; `translations`
 * holds `{ "<code>": { name, description? } }` (a day's label is its `name`). No list of languages
 * lives here: any code the app has a folder for can be written, and a reader falls back (chosen
 * language → English → the original) so nobody ever sees an empty name.
 */
export type Translation = { name: string; description?: string }
export type Translations = Record<string, Translation>
/**
 * One text in other languages, `{ "en": "…", "fi": "…" }`: the `<field>_translations` beside a text
 * that has no name of its own — a block's goal, a version, a row's note, a load in words.
 */
export type TextTranslations = Record<string, string>

/** The language of the row's own text. */
export const ORIGINAL_LANGUAGE = 'sv'
/** Where a missing translation falls back to, before the original. */
export const FALLBACK_LANGUAGE = 'en'
/** More languages than any real list — a cap so one row cannot grow without end. */
export const MAX_TRANSLATIONS = 30

const LANGUAGE_CODE = /^[a-z]{2,3}$/

export function isLanguageCode(v: unknown): v is string {
  return typeof v === 'string' && LANGUAGE_CODE.test(v)
}

export interface TranslationLimits {
  nameMax: number
  descriptionMax: number
  /** What the row is, for the messages: "exercise", "workout", … */
  what: string
  /** Where the original is changed, for the messages: "PATCH the exercise". */
  originalHint: string
}

/** Only well-formed entries survive (the jsonb is trusted, but never blindly). */
export function cleanTranslations(raw: unknown): Translations {
  const out: Translations = {}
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
export function nameIn(original: string, translations: unknown, lang: string): string {
  if (lang === ORIGINAL_LANGUAGE) return original
  const t = cleanTranslations(translations)
  return t[lang]?.name ?? t[FALLBACK_LANGUAGE]?.name ?? original
}

export function normalizeTranslation(lang: string, body: unknown, limits: TranslationLimits):
  | { ok: true; value: Translation }
  | { ok: false; error: string; message: string } {
  if (!isLanguageCode(lang)) return { ok: false, error: 'invalid_language', message: 'Use a two- or three-letter language code, e.g. en or fi.' }
  if (lang === ORIGINAL_LANGUAGE) return { ok: false, error: 'original_language', message: `Swedish is the original: change the ${limits.what}'s own name instead (${limits.originalHint}).` }
  if (!body || typeof body !== 'object') return { ok: false, error: 'invalid_body', message: 'Send { "name": "…", "description"?: "…" }.' }
  const b = body as Record<string, unknown>
  const name = typeof b.name === 'string' ? b.name.trim() : ''
  if (!name || name.length > limits.nameMax) return { ok: false, error: 'invalid_name', message: `name is required, at most ${limits.nameMax} characters.` }
  if (b.description !== undefined && b.description !== null && typeof b.description !== 'string') {
    return { ok: false, error: 'invalid_description', message: 'description must be text.' }
  }
  const description = typeof b.description === 'string' ? b.description.trim() : ''
  if (description.length > limits.descriptionMax) return { ok: false, error: 'invalid_description', message: `description is at most ${limits.descriptionMax} characters.` }
  return { ok: true, value: description ? { name, description } : { name } }
}

/**
 * The whole `translations` object of a create / PATCH body (an editor sends every language at
 * once): { "<code>": { name, description? } }. An entry with an empty name is dropped (= that
 * language removed).
 */
export function normalizeTranslationMap(raw: unknown, limits: TranslationLimits): { ok: true; value: Translations } | { ok: false; error: string; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'invalid_translations', message: 'translations is an object: { "en": { "name": "…" }, "fi": { … } }.' }
  const out: Translations = {}
  for (const [lang, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (entry && typeof entry === 'object' && typeof (entry as { name?: unknown }).name === 'string' && !(entry as { name: string }).name.trim()) continue
    const v = normalizeTranslation(lang, entry, limits)
    if (!v.ok) return v
    out[lang] = v.value
  }
  if (Object.keys(out).length > MAX_TRANSLATIONS) return { ok: false, error: 'too_many_translations', message: `At most ${MAX_TRANSLATIONS} languages per ${limits.what}.` }
  return { ok: true, value: out }
}

/** `<field>_translations` as it is stored: trimmed, an empty text = that language removed, undefined when nothing is left. */
export function normalizeTextTranslations(raw: unknown, max: number): { ok: true; value: TextTranslations | undefined } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true, value: undefined }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false }
  const out: TextTranslations = {}
  for (const [lang, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!isLanguageCode(lang) || lang === ORIGINAL_LANGUAGE || typeof v !== 'string') return { ok: false }
    const t = v.trim()
    if (t.length > max) return { ok: false }
    if (t) out[lang] = t
  }
  const n = Object.keys(out).length
  if (n > MAX_TRANSLATIONS) return { ok: false }
  return { ok: true, value: n > 0 ? out : undefined }
}
