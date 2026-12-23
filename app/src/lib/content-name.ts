/**
 * Names a person wrote (a workout, a program, a program day) in the reader's language. The text
 * on the row is the original (Swedish); a translation comes from the object itself
 * (`translations`, on full workout / program reads) or from the space's name list (GET
 * /api/names/:orgId, id → { sv, en, fi … }) for the places that only carry `{ id, name }`.
 * Missing: English, then the original. Pure.
 */
export type NameMap = Record<string, Record<string, string>>
export interface SpaceNames { workouts: NameMap; programs: NameMap; days: NameMap }
export type Translations = Record<string, { name: string; description?: string }>
/** One text in other languages — the `<field>_translations` beside a goal, a version, a note, a load in words. */
export type TextTranslations = Record<string, string>

const ORIGINAL = 'sv'
const FALLBACK = 'en'

export function pickName(original: string, own: Translations | undefined, listed: Record<string, string> | undefined, lang: string): string {
  if (lang === ORIGINAL) return original
  return own?.[lang]?.name || listed?.[lang] || own?.[FALLBACK]?.name || listed?.[FALLBACK] || original
}

/** The description in `lang` (only the object's own translations carry descriptions). */
export function pickDescription(original: string | null, own: Translations | undefined, lang: string): string | null {
  if (lang === ORIGINAL || !original) return original
  return own?.[lang]?.description || own?.[FALLBACK]?.description || original
}

/** A text that carries its own translations, in `lang`. */
export function pickText(original: string, own: TextTranslations | undefined, lang: string): string {
  if (lang === ORIGINAL) return original
  return own?.[lang] || own?.[FALLBACK] || original
}
