import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { EQUIPMENT, LOAD_TYPES, MOVEMENT_PATTERNS, type Equipment, type Exercise, type ExerciseInput, type LoadType, type MovementPattern } from '@/hooks/useExercises'
import { Pills } from '@/components/ui/Pills'
import { SoftCard } from '@/components/soft/SoftCard'
import { PRIMARY } from '@/components/soft/soft'
import { H2, LABEL, MultiPills } from '../ui'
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
 * The one exercise form (create + edit), in soft cards (Skapa, 2026-12-17): basics · what kind
 * (movement, load, equipment as pills) · media · muscles as comma-separated tags. Media upload lives OUTSIDE this form (MediaSlot on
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
    <form onSubmit={submit} onBlur={autosave ? () => autosave.onBlur() : undefined} className="space-y-8" noValidate>
      <section className="space-y-3" aria-labelledby="exBasics">
        <h2 id="exBasics" className={H2}>{t('exercises:editor.sectionBasics')}</h2>
        <SoftCard className="space-y-5">
          <Field label={t('exercises:fields.name')} htmlFor="exName" error={error?.field === 'name' ? error.text : liveNameError}>
            <Input id="exName" required maxLength={120} value={v.name} onChange={(e) => set('name', e.target.value)} invalid={error?.field === 'name'} autoFocus={!initial.name} />
          </Field>
          <Field label={t('exercises:fields.description')} htmlFor="exDescription" hint={t('exercises:fields.descriptionHint')}>
            <Textarea id="exDescription" maxLength={4000} rows={4} value={v.description} onChange={(e) => set('description', e.target.value)} />
          </Field>
          {/* one name per language the app has (the folders in app/src/locales) — Swedish is the field above */}
          <details className="group rounded-control bg-paper px-4 py-1 [&_summary::-webkit-details-marker]:hidden">
            <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-3 text-[0.95rem] font-medium text-ink [touch-action:manipulation]">
              {t('exercises:editor.otherLanguages')}
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true" className="shrink-0 text-faint transition-transform group-open:rotate-90"><path d="m9 6 6 6-6 6" /></svg>
            </summary>
            <div className="space-y-4 pb-4 pt-1">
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
            </div>
          </details>
        </SoftCard>
      </section>

      <section className="space-y-3" aria-labelledby="exKind">
        <h2 id="exKind" className={H2}>{t('exercises:editor.sectionKind')}</h2>
        <SoftCard className="space-y-6">
          <div>
            <p className={LABEL}>{t('exercises:fields.movementPattern')}</p>
            <Pills options={MOVEMENT_PATTERNS} value={v.movement_pattern} onChange={(m) => set('movement_pattern', m)} label={t('exercises:fields.movementPattern')} render={(m) => t(`exercises:movement.${m}`)} />
          </div>
          <div>
            <p className={LABEL}>{t('exercises:fields.loadType')}</p>
            <Pills options={LOAD_TYPES} value={v.load_type} onChange={(l) => set('load_type', l)} label={t('exercises:fields.loadType')} render={(l) => t(`exercises:loadType.${l}`)} />
          </div>
          <div>
            <p className={LABEL}>{t('exercises:fields.equipment')}</p>
            <MultiPills options={EQUIPMENT} values={v.equipment} onChange={(list) => set('equipment', list)} label={t('exercises:fields.equipment')} render={(x) => t(`exercises:equipment.${x}`)} />
          </div>
        </SoftCard>
      </section>

      <section className="space-y-3" aria-labelledby="exMedia">
        <h2 id="exMedia" className={H2}>{t('exercises:editor.sectionMedia')}</h2>
        <SoftCard className="space-y-6">
          {mediaSlots ?? <p className="text-[0.9rem] leading-[1.6] text-muted">{t('exercises:editor.mediaAfterCreate')}</p>}
          <Field label={t('exercises:fields.videoUrl')} htmlFor="exVideoUrl" error={error?.field === 'video_url' ? error.text : liveVideoError} hint={t('exercises:fields.videoUrlHint')}>
            <Input id="exVideoUrl" type="url" inputMode="url" maxLength={500} placeholder="https://" value={v.video_url} onChange={(e) => set('video_url', e.target.value)} invalid={error?.field === 'video_url'} />
          </Field>
        </SoftCard>
      </section>

      <section className="space-y-3" aria-labelledby="exMuscles">
        <h2 id="exMuscles" className={H2}>{t('exercises:editor.sectionMuscles')}</h2>
        <SoftCard className="space-y-5">
          <Field label={t('exercises:fields.primaryMuscles')} htmlFor="exPrimary" hint={t('exercises:fields.tagsHint')}>
            <Input id="exPrimary" value={v.primary_muscles} onChange={(e) => set('primary_muscles', e.target.value)} />
          </Field>
          <Field label={t('exercises:fields.secondaryMuscles')} htmlFor="exSecondary">
            <Input id="exSecondary" value={v.secondary_muscles} onChange={(e) => set('secondary_muscles', e.target.value)} />
          </Field>
        </SoftCard>
      </section>

      {autosave ? null : (
        <div className="space-y-3">
          {error && error.field === null ? <p role="alert" className="text-[0.9rem] text-danger">{error.text}</p> : null}
          <button type="submit" className={PRIMARY} disabled={pending} aria-busy={pending || undefined}>{submitLabel}</button>
        </div>
      )}
    </form>
  )
}
