import { useTranslation } from 'react-i18next'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { Textarea } from '@/components/ui/Textarea'
import { DEFAULT_LANGUAGE, LANGUAGES, languageNameIn } from '@/locales/languages'
import type { Translations } from '@/lib/content-name'

/**
 * The name (and description) in every other language the app has — one block per language,
 * discovered from the locale folders, so a new language shows up here by itself. The fields
 * above it are the original (Swedish). An empty name means "not translated": readers then see
 * English, then the original.
 */
export function TranslationFields({ idPrefix, value, onChange, nameMax, descriptionMax }: {
  idPrefix: string
  value: Translations
  onChange: (next: Translations) => void
  nameMax: number
  /** Leave out for things that have only a name. */
  descriptionMax?: number
}) {
  const { t, i18n } = useTranslation('common')
  const set = (code: string, patch: { name?: string; description?: string }) =>
    onChange({ ...value, [code]: { name: value[code]?.name ?? '', ...(value[code]?.description ? { description: value[code]!.description } : {}), ...patch } })
  return (
    <div className="space-y-5" data-testid={`${idPrefix}-translations`}>
      {LANGUAGES.filter((l) => l.code !== DEFAULT_LANGUAGE).map((l) => (
        <div key={l.code} className="space-y-3 border-l border-line pl-4">
          <Field label={t('language.nameIn', { language: languageNameIn(l.code, i18n.language) })} htmlFor={`${idPrefix}-name-${l.code}`}>
            <Input id={`${idPrefix}-name-${l.code}`} maxLength={nameMax} value={value[l.code]?.name ?? ''} onChange={(e) => set(l.code, { name: e.target.value })} />
          </Field>
          {descriptionMax ? (
            <Field label={t('language.descriptionIn', { language: languageNameIn(l.code, i18n.language) })} htmlFor={`${idPrefix}-description-${l.code}`}>
              <Textarea id={`${idPrefix}-description-${l.code}`} rows={3} maxLength={descriptionMax} value={value[l.code]?.description ?? ''} onChange={(e) => set(l.code, { description: e.target.value })} />
            </Field>
          ) : null}
        </div>
      ))}
    </div>
  )
}

/** The form's translations as the API takes them: trimmed, languages without a name left out. */
export function cleanTranslationInput(value: Translations): Translations {
  const out: Translations = {}
  for (const [code, t] of Object.entries(value)) {
    const name = t.name.trim()
    if (!name) continue
    const description = t.description?.trim()
    out[code] = description ? { name, description } : { name }
  }
  return out
}
