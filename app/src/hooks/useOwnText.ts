/**
 * Texts that carry their translations beside them, in the language the app is shown in: an
 * exercise's or a workout's description (`translations`), and the texts without a name — a block's
 * goal, a version, a row's note (`<field>_translations`). Names go through useContentName.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { pickDescription, pickText, type TextTranslations, type Translations } from '@/lib/content-name'

export function useOwnText(): {
  text: (original: string, translations: TextTranslations | undefined) => string
  description: (original: string | null, translations: Translations | undefined) => string | null
} {
  const { i18n } = useTranslation()
  const lang = i18n.resolvedLanguage ?? i18n.language
  return useMemo(() => ({
    text: (original, translations) => pickText(original, translations, lang),
    description: (original, translations) => pickDescription(original, translations, lang),
  }), [lang])
}
