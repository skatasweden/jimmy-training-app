import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { EQUIPMENT, LOAD_TYPES, MOVEMENT_PATTERNS, type Equipment, type Exercise, type ExerciseInput, type LoadType, type MovementPattern } from '@/hooks/useExercises'
import { Button } from '@/components/ui/Button'
import { ChipGroup, ChipMultiGroup } from '@/components/ui/ChipGroup'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { Textarea } from '@/components/ui/Textarea'
import { DEFAULT_LANGUAGE, LANGUAGES, languageNameIn } from '@/locales/languages'

export interface ExerciseFormValues {
  name: string
  /** Every other language than Swedish: { "<code>": { name, description? } }. */
  translations: Record<string, { name: string; description?: string }>
  description: string
  movement_pattern: MovementPattern
  load_type: LoadType
  equipment: Equipment[]
  primary_muscles: string
  secondary_muscles: string
  video_url: string
}

export function valuesFromExercise(ex?: Exercise | null): ExerciseFormValues {
  return {
    name: ex?.name ?? '',
    translations: ex?.translations ?? {},
    description: ex?.description ?? '',
    movement_pattern: ex?.movement_pattern ?? 'other',
    load_type: ex?.load_type ?? 'weight',
    equipment: ex?.equipment ?? [],
    primary_muscles: (ex?.primary_muscles ?? []).join(', '),
    secondary_muscles: (ex?.secondary_muscles ?? []).join(', '),
    video_url: ex?.video_url ?? '',
  }
}

const splitTags = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean)

/**
 * Form values → API body when the draft is valid, null otherwise. The autosave engine never
 * writes a null draft — the same client gates the submit path enforces (name required, video
 * link must be https), mirrored from server/exercise/validate.ts.
 */
export function draftFromValues(v: ExerciseFormValues): ExerciseInput | null {
  if (v.name.trim().length === 0) return null
  const url = v.video_url.trim()
  if (url && !url.startsWith('https://')) return null
  return toExerciseInput(v)
}

/** Form values → the API body (server WRITABLE_FIELDS shape). Empty strings become null. */
export function toExerciseInput(v: ExerciseFormValues): ExerciseInput {
  return {
    name: v.name.trim(),
    translations: Object.fromEntries(
      Object.entries(v.translations)
        .filter(([, t]) => t.name.trim())
        .map(([lang, t]) => [lang, t.description ? { name: t.name.trim(), description: t.description } : { name: t.name.trim() }]),
    ),
    description: v.description.trim() || null,
    movement_pattern: v.movement_pattern,
    load_type: v.load_type,
    equipment: v.equipment,
    primary_muscles: splitTags(v.primary_muscles),
    secondary_muscles: splitTags(v.secondary_muscles),
    video_url: v.video_url.trim() || null,
  }
}

/**
 * The one exercise form (create + edit). Basics · load/equipment as chips · muscles as
 * comma-separated tags · external video link. Media upload lives OUTSIDE this form (MediaSlot on
 * the editor page) because it needs an existing id.
 */
export function ExerciseForm({
  initial,
  submitLabel,
  onSubmit,
  pending,
  autosave,
  mediaSlots,
}: {
  initial: ExerciseFormValues
  /** Create mode: explicit submit. Not used when `autosave` is set. */
  submitLabel?: string
  onSubmit?: (input: ExerciseInput) => Promise<void>
  pending?: boolean
  /** Edit mode: every change emits the shaped draft (null while invalid); blur flushes (D1 — no Save button). */
  autosave?: { onDraft: (input: ExerciseInput | null) => void; onBlur: () => void }
  /** Upload slots (image/video) rendered inside the Media section — only when the exercise exists. */
  mediaSlots?: ReactNode
}) {
  const { t, i18n } = useTranslation(['exercises', 'common'])
  const [v, setV] = useState<ExerciseFormValues>(initial)
  const [error, setError] = useState<{ field: 'name' | 'video_url' | null; text: string } | null>(null)
  const set = <K extends keyof ExerciseFormValues>(k: K, val: ExerciseFormValues[K]) => {
    setV((s) => {
      const next = { ...s, [k]: val }
      autosave?.onDraft(draftFromValues(next))
      return next
    })
  }

  // Autosave mode surfaces the two client gates live, on the field itself.
  const liveNameError = autosave && v.name.trim().length === 0 ? t('exercises:errors.invalidName') : null
  const trimmedUrl = v.video_url.trim()
  const liveVideoError = autosave && trimmedUrl && !trimmedUrl.startsWith('https://') ? t('exercises:errors.invalidVideoUrl') : null

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (autosave) {
      autosave.onBlur() // Enter in a field = flush, never a page submit
      return
    }
    setError(null)
    if (v.name.trim().length === 0) {
      setError({ field: 'name', text: t('exercises:errors.invalidName') })
      return
    }
    try {
      await onSubmit?.(toExerciseInput(v))
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_name') setError({ field: 'name', text: t('exercises:errors.invalidName') })
      else if (err instanceof ApiError && err.code === 'invalid_video_url') setError({ field: 'video_url', text: t('exercises:errors.invalidVideoUrl') })
      else setError({ field: null, text: apiErrorText(err) })
    }
  }

  return (
    <form onSubmit={submit} onBlur={autosave ? () => autosave.onBlur() : undefined} className="space-y-10" noValidate>
      <section className="space-y-5">
        <p className="eyebrow">{t('exercises:editor.sectionBasics')}</p>
        <Field label={t('exercises:fields.name')} htmlFor="exName" error={error?.field === 'name' ? error.text : liveNameError}>
          <Input id="exName" required maxLength={120} value={v.name} onChange={(e) => set('name', e.target.value)} invalid={error?.field === 'name'} autoFocus={!initial.name} />
        </Field>
        {/* one name per language the app has (the folders in app/src/locales) — Swedish is the field above */}
        {LANGUAGES.filter((l) => l.code !== DEFAULT_LANGUAGE).map((l) => (
          <Field key={l.code} label={t('exercises:fields.nameIn', { language: languageNameIn(l.code, i18n.language) })} htmlFor={`exName-${l.code}`}>
            <Input
              id={`exName-${l.code}`}
              lang={l.code}
              maxLength={120}
              value={v.translations[l.code]?.name ?? ''}
              onChange={(e) => set('translations', { ...v.translations, [l.code]: { ...v.translations[l.code], name: e.target.value } })}
            />
          </Field>
        ))}
        <Field label={t('exercises:fields.description')} htmlFor="exDescription" hint={t('exercises:fields.descriptionHint')}>
          <Textarea id="exDescription" maxLength={4000} rows={5} value={v.description} onChange={(e) => set('description', e.target.value)} />
        </Field>
        <div className="space-y-2">
          <p className="eyebrow eyebrow--faint">{t('exercises:fields.movementPattern')}</p>
          <ChipGroup options={MOVEMENT_PATTERNS} value={v.movement_pattern} onChange={(m) => set('movement_pattern', m ?? 'other')} allowEmpty={false} label={t('exercises:fields.movementPattern')} render={(m) => t(`exercises:movement.${m}`)} />
        </div>
        <div className="space-y-2">
          <p className="eyebrow eyebrow--faint">{t('exercises:fields.loadType')}</p>
          <ChipGroup options={LOAD_TYPES} value={v.load_type} onChange={(l) => set('load_type', l ?? 'weight')} allowEmpty={false} label={t('exercises:fields.loadType')} render={(l) => t(`exercises:loadType.${l}`)} />
        </div>
        <div className="space-y-2">
          <p className="eyebrow eyebrow--faint">{t('exercises:fields.equipment')}</p>
          <ChipMultiGroup options={EQUIPMENT} values={v.equipment} onChange={(list) => set('equipment', list)} label={t('exercises:fields.equipment')} render={(x) => t(`exercises:equipment.${x}`)} />
        </div>
      </section>

      <section className="space-y-5">
        <p className="eyebrow">{t('exercises:editor.sectionMuscles')}</p>
        <Field label={t('exercises:fields.primaryMuscles')} htmlFor="exPrimary" hint={t('exercises:fields.tagsHint')}>
          <Input id="exPrimary" value={v.primary_muscles} onChange={(e) => set('primary_muscles', e.target.value)} />
        </Field>
        <Field label={t('exercises:fields.secondaryMuscles')} htmlFor="exSecondary">
          <Input id="exSecondary" value={v.secondary_muscles} onChange={(e) => set('secondary_muscles', e.target.value)} />
        </Field>
      </section>

      <section className="space-y-5">
        <p className="eyebrow">{t('exercises:editor.sectionMedia')}</p>
        {mediaSlots}
        <Field label={t('exercises:fields.videoUrl')} htmlFor="exVideoUrl" error={error?.field === 'video_url' ? error.text : liveVideoError} hint={t('exercises:fields.videoUrlHint')}>
          <Input id="exVideoUrl" type="url" inputMode="url" maxLength={500} placeholder="https://" value={v.video_url} onChange={(e) => set('video_url', e.target.value)} invalid={error?.field === 'video_url'} />
        </Field>
      </section>

      {autosave ? null : (
        <div className="flex flex-wrap items-center justify-end gap-4 border-t border-line pt-6">
          {error && error.field === null ? <p role="alert" className="mr-auto text-[0.85rem] text-danger">{error.text}</p> : null}
          <Button type="submit" variant="primary" loading={pending}>{submitLabel}</Button>
        </div>
      )}
    </form>
  )
}
