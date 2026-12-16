import { useTranslation } from 'react-i18next'
import { WORKOUT_LIMITS, type Workout, type WorkoutInput } from '@/hooks/useWorkouts'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'
import { Textarea } from '@/components/ui/Textarea'
import { cleanTranslationInput, TranslationFields } from '@/components/language/TranslationFields'
import type { Translations } from '@/lib/content-name'

export interface WorkoutFormValues {
  name: string
  description: string
  est_duration_min: string
  tags: string
  /** The name/description in other languages. */
  translations: Translations
}

export type WorkoutFieldError = { field: 'name' | 'est_duration_min' | null; text: string }

export function valuesFromWorkout(w?: Workout | null): WorkoutFormValues {
  return {
    name: w?.name ?? '',
    description: w?.description ?? '',
    est_duration_min: w?.est_duration_min ? String(w.est_duration_min) : '',
    tags: (w?.tags ?? []).join(', '),
    translations: w?.translations ?? {},
  }
}

const splitTags = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean)

/** Form values → the API body (server WRITABLE_FIELDS). Empty strings become null. */
export function toWorkoutInput(v: WorkoutFormValues): WorkoutInput {
  const raw = v.est_duration_min.trim().replace(',', '.')
  const dur = raw ? Number(raw) : null
  return {
    name: v.name.trim(),
    description: v.description.trim() || null,
    est_duration_min: dur === null || !Number.isFinite(dur) ? null : Math.round(dur),
    tags: splitTags(v.tags),
    translations: cleanTranslationInput(v.translations),
  }
}

/** Client-side check before a save; returns the field error or null. Mirrors the server's caps. */
export function validateWorkoutValues(v: WorkoutFormValues, t: (k: string) => string): WorkoutFieldError | null {
  if (v.name.trim().length === 0 || v.name.trim().length > WORKOUT_LIMITS.nameMax) return { field: 'name', text: t('workouts:errors.invalidName') }
  if (v.est_duration_min.trim()) {
    const d = toWorkoutInput(v).est_duration_min
    if (d === null || d === undefined || d < 1 || d > WORKOUT_LIMITS.durationMax) return { field: 'est_duration_min', text: t('workouts:errors.invalidDuration') }
  }
  return null
}

/**
 * The workout meta fields (name · description · estimated duration · tags) as a controlled
 * fieldset — the create page and the editor wrap them in THEIR form so each screen keeps ONE
 * primary button (the editor saves meta + rows together).
 */
export function WorkoutMetaFields({
  values,
  onChange,
  error,
  compact = false,
}: {
  values: WorkoutFormValues
  onChange: (v: WorkoutFormValues) => void
  error?: WorkoutFieldError | null
  /** Create mode: name only + a hint (the rest is edited on the editor). */
  compact?: boolean
}) {
  const { t } = useTranslation('workouts')
  const set = <K extends keyof WorkoutFormValues>(k: K, val: WorkoutFormValues[K]) => onChange({ ...values, [k]: val })

  return (
    <section className="space-y-5">
      {!compact ? <p className="eyebrow">{t('editor.sectionBasics')}</p> : null}
      <Field label={t('fields.name')} htmlFor="woName" error={error?.field === 'name' ? error.text : null} hint={compact ? t('editor.createHint') : undefined}>
        <Input id="woName" required maxLength={WORKOUT_LIMITS.nameMax} value={values.name} onChange={(e) => set('name', e.target.value)} invalid={error?.field === 'name'} autoFocus={compact} />
      </Field>
      {!compact ? (
        <>
          <Field label={t('fields.description')} htmlFor="woDescription" hint={t('fields.descriptionHint')}>
            <Textarea id="woDescription" maxLength={WORKOUT_LIMITS.descriptionMax} rows={4} value={values.description} onChange={(e) => set('description', e.target.value)} />
          </Field>
          <div className="grid gap-5 md:grid-cols-[180px_1fr]">
            <Field label={t('fields.estDuration')} htmlFor="woDuration" error={error?.field === 'est_duration_min' ? error.text : null}>
              <NumberInput id="woDuration" mode="numeric" maxLength={3} value={values.est_duration_min} onChange={(e) => set('est_duration_min', e.target.value)} invalid={error?.field === 'est_duration_min'} />
            </Field>
            <Field label={t('fields.tags')} htmlFor="woTags" hint={t('fields.tagsHint')}>
              <Input id="woTags" value={values.tags} onChange={(e) => set('tags', e.target.value)} />
            </Field>
          </div>
          <TranslationFields idPrefix="wo" value={values.translations} onChange={(next) => set('translations', next)} nameMax={WORKOUT_LIMITS.nameMax} descriptionMax={WORKOUT_LIMITS.descriptionMax} />
        </>
      ) : null}
    </section>
  )
}
