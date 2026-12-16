import { useTranslation } from 'react-i18next'
import { PROGRAM_LIMITS, SCHEDULE_MODES, type Program, type ProgramInput, type ScheduleMode } from '@/hooks/usePrograms'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'
import { Segmented } from '@/components/ui/Segmented'
import { Textarea } from '@/components/ui/Textarea'
import { cleanTranslationInput, TranslationFields } from '@/components/language/TranslationFields'
import type { Translations } from '@/lib/content-name'

export interface ProgramFormValues {
  name: string
  description: string
  category: string
  schedule_mode: ScheduleMode
  length_weeks: string
  is_template: boolean
  /** The name/description in other languages. */
  translations: Translations
}

export type ProgramFieldError = { field: 'name' | 'length_weeks' | 'schedule_mode' | null; text: string }

export function valuesFromProgram(p?: Program | null): ProgramFormValues {
  return {
    name: p?.name ?? '',
    description: p?.description ?? '',
    category: p?.category ?? '',
    schedule_mode: p?.schedule_mode ?? 'sequence',
    length_weeks: p?.length_weeks ? String(p.length_weeks) : p?.schedule_mode === 'weekly' || !p ? String(PROGRAM_LIMITS.lengthWeeksDefault) : '',
    is_template: p?.is_template ?? false,
    translations: p?.translations ?? {},
  }
}

function parseWeeks(s: string): number | null {
  const raw = s.trim()
  if (!raw) return null
  const n = Number(raw)
  return Number.isFinite(n) ? Math.round(n) : null
}

/** Form values → the API body (server WRITABLE_FIELDS). Sequence never sends a length. */
export function toProgramInput(v: ProgramFormValues): ProgramInput {
  return {
    name: v.name.trim(),
    description: v.description.trim() || null,
    category: v.category.trim() || null,
    schedule_mode: v.schedule_mode,
    length_weeks: v.schedule_mode === 'weekly' ? parseWeeks(v.length_weeks) ?? PROGRAM_LIMITS.lengthWeeksDefault : null,
    is_template: v.is_template,
    translations: cleanTranslationInput(v.translations),
  }
}

/** Client-side check before a save; returns the field error or null. Mirrors the server's caps. `minWeeks` = the highest planned week (never shrink below it). */
export function validateProgramValues(v: ProgramFormValues, t: (k: string) => string, minWeeks = 0): ProgramFieldError | null {
  if (v.name.trim().length === 0 || v.name.trim().length > PROGRAM_LIMITS.nameMax) return { field: 'name', text: t('programs:errors.invalidName') }
  if (v.schedule_mode === 'weekly') {
    const w = parseWeeks(v.length_weeks)
    if (w === null || w < PROGRAM_LIMITS.lengthWeeksMin || w > PROGRAM_LIMITS.lengthWeeksMax || w < minWeeks) return { field: 'length_weeks', text: t('programs:errors.invalidLengthWeeks') }
  }
  return null
}

/**
 * The program meta fields (name · description · mode · weeks · template) as a controlled
 * fieldset — the create page and the editor wrap them in THEIR form so each screen keeps ONE
 * primary button (the editor saves meta + days together). `modeLocked` (the program has days)
 * disables the mode control and explains why — the server answers 409 for the same reason.
 */
export function ProgramMetaFields({
  values,
  onChange,
  error,
  compact = false,
  modeLocked = false,
  categorySuggestions = [],
}: {
  values: ProgramFormValues
  onChange: (v: ProgramFormValues) => void
  error?: ProgramFieldError | null
  /** Create mode: name + mode (+ weeks) and a hint (the rest is edited on the editor). */
  compact?: boolean
  modeLocked?: boolean
  /** The org's categories in use — offered as datalist suggestions so spelling stays consistent. */
  categorySuggestions?: readonly string[]
}) {
  const { t } = useTranslation('programs')
  const set = <K extends keyof ProgramFormValues>(k: K, val: ProgramFormValues[K]) => onChange({ ...values, [k]: val })

  return (
    <section className="space-y-5">
      {!compact ? <p className="eyebrow">{t('editor.sectionBasics')}</p> : null}
      <Field label={t('fields.name')} htmlFor="prName" error={error?.field === 'name' ? error.text : null} hint={compact ? t('editor.createHint') : undefined}>
        <Input id="prName" required maxLength={PROGRAM_LIMITS.nameMax} value={values.name} onChange={(e) => set('name', e.target.value)} invalid={error?.field === 'name'} autoFocus={compact} />
      </Field>
      {!compact ? (
        <Field label={t('fields.description')} htmlFor="prDescription" hint={t('fields.descriptionHint')}>
          <Textarea id="prDescription" maxLength={PROGRAM_LIMITS.descriptionMax} rows={4} value={values.description} onChange={(e) => set('description', e.target.value)} />
        </Field>
      ) : null}
      {!compact ? <TranslationFields idPrefix="pr" value={values.translations} onChange={(next) => set('translations', next)} nameMax={PROGRAM_LIMITS.nameMax} descriptionMax={PROGRAM_LIMITS.descriptionMax} /> : null}
      {!compact ? (
        <Field label={t('fields.category')} htmlFor="prCategory" hint={t('fields.categoryHint')}>
          <Input id="prCategory" list="prCategoryOptions" maxLength={PROGRAM_LIMITS.categoryMax} value={values.category} onChange={(e) => set('category', e.target.value)} autoComplete="off" />
          {categorySuggestions.length > 0 ? (
            <datalist id="prCategoryOptions">
              {categorySuggestions.map((c) => <option key={c} value={c} />)}
            </datalist>
          ) : null}
        </Field>
      ) : null}
      <div className="grid gap-5 md:grid-cols-[1fr_180px]">
        <div className="block">
          <span className="eyebrow eyebrow--faint mb-2 block">{t('fields.mode')}</span>
          <Segmented
            options={SCHEDULE_MODES}
            value={values.schedule_mode}
            onChange={(m) => set('schedule_mode', m)}
            label={t('fields.mode')}
            disabled={modeLocked}
            render={(m) => t(`mode.${m}`)}
          />
          {error?.field === 'schedule_mode' ? (
            <p role="alert" className="mt-2 text-[0.85rem] text-danger">{error.text}</p>
          ) : (
            <p className="mt-2 text-[0.85rem] text-muted">{modeLocked ? t('editor.modeLocked') : t('fields.modeHint')}</p>
          )}
          <p className="text-[0.85rem] text-muted">{t('editor.syncNote')}</p>
        </div>
        {values.schedule_mode === 'weekly' ? (
          <Field label={t('fields.lengthWeeks')} htmlFor="prWeeks" error={error?.field === 'length_weeks' ? error.text : null}>
            <NumberInput id="prWeeks" mode="numeric" maxLength={2} value={values.length_weeks} onChange={(e) => set('length_weeks', e.target.value)} invalid={error?.field === 'length_weeks'} />
          </Field>
        ) : null}
      </div>
      {!compact ? (
        <label className="flex items-start gap-3 cursor-pointer">
          <input type="checkbox" className="mt-[3px] h-4 w-4 accent-accent" checked={values.is_template} onChange={(e) => set('is_template', e.target.checked)} />
          <span>
            <span className="block text-[0.95rem] text-ink">{t('fields.isTemplate')}</span>
            <span className="block text-[0.85rem] text-muted">{t('fields.isTemplateHint')}</span>
          </span>
        </label>
      ) : null}
    </section>
  )
}
