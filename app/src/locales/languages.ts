/**
 * The UI languages — discovered, never listed by hand.
 *
 * A language is a folder `app/src/locales/<code>/` holding one JSON file per namespace plus
 * `_language.json` = `{ "name": "<the language's name in itself>", "order": <n> }`. Adding a
 * language is adding that folder: the picker, the detector, the parity test and the profile all
 * read this module. Swedish is the source language and the last fallback.
 */
type LanguageMeta = { name: string; order: number }

const metas = import.meta.glob<LanguageMeta>('./*/_language.json', { eager: true, import: 'default' })

export type LanguageCode = string

export type Language = { code: LanguageCode; name: string }

export const LANGUAGES: readonly Language[] = Object.entries(metas)
  .map(([path, meta]) => ({ code: path.split('/')[1]!, name: meta.name, order: meta.order }))
  .sort((a, b) => a.order - b.order)
  .map(({ code, name }) => ({ code, name }))

export const SUPPORTED_LANGUAGE_CODES: readonly LanguageCode[] = LANGUAGES.map((l) => l.code)

export const DEFAULT_LANGUAGE: LanguageCode = 'sv'

/** The order a missing text falls back through: the chosen language, then English, then Swedish. */
export const FALLBACK_CHAIN: readonly LanguageCode[] = ['en', DEFAULT_LANGUAGE]

/** 'fi-FI', 'en-US', 'sv' … → a supported code, or null. */
export function supportedLanguage(tag: string | null | undefined): LanguageCode | null {
  if (!tag) return null
  const base = tag.toLowerCase().split(/[-_]/)[0]!
  return SUPPORTED_LANGUAGE_CODES.includes(base) ? base : null
}

/**
 * A language's name in the language the app is shown in ("finska" in Swedish, "Finnish" in
 * English) — for labels such as "Namn på finska". The picker keeps each language's own name.
 */
export function languageNameIn(code: LanguageCode, uiLanguage: string): string {
  try {
    const name = new Intl.DisplayNames([uiLanguage], { type: 'language' }).of(code)
    if (name && name !== code) return name
  } catch { /* an engine without DisplayNames: fall through */ }
  return LANGUAGES.find((l) => l.code === code)?.name ?? code
}
