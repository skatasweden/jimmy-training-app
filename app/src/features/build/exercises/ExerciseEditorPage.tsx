import { useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { useAuth } from '@/lib/auth'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import {
  useCreateExercise, useDeleteExercise, useExercise, useExerciseMediaUrls, useRemoveExerciseMedia, useUpdateExercise, useUploadExerciseMedia,
  type Exercise, type ExerciseInput,
} from '@/hooks/useExercises'
import { useAutosave } from '@/hooks/useAutosave'
import { SaveStatusChip } from '@/components/ui/SaveStatusChip'
import { SoftCard } from '@/components/soft/SoftCard'
import { DANGER_SMALL, FACT, QUIET, QUIET_SMALL } from '@/components/soft/soft'
import { BuildTop } from '../ui'
import { ExerciseForm, toExerciseInput, valuesFromExercise } from './ExerciseForm'
import { MediaSlot } from '@/components/media/MediaSlot'
import { DemoVideo } from '@/components/media/DemoVideo'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useOwnText } from '@/hooks/useOwnText'

/**
 * `/train/build/exercises/new` and `/train/build/exercises/:exerciseId` — ONE editor, in soft cards (2026-12-17), over the shared exercise
 * list (spec 2026-11-22 §4.4). Create → POST → lands on the exercise's URL; a name that already
 * exists lands on the existing exercise. An exercise YOU added autosaves every change (PATCH via
 * useAutosave), uploads media immediately and deletes behind an inline confirm. An exercise
 * somebody else added is shown read-only: everybody uses it, only its author changes it.
 */
export function ExerciseEditorPage() {
  const { exerciseId } = useParams<{ exerciseId: string }>()
  const isNew = !exerciseId || exerciseId === 'new'
  return isNew ? <CreateExercise /> : <EditExercise exerciseId={exerciseId} />
}

function CreateExercise() {
  const { t } = useTranslation('exercises')
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const navigate = useNavigate()
  const create = useCreateExercise(orgId)
  // "Skapa «sökordet»" in the gallery lands here with the name already written.
  const [params] = useSearchParams()
  const start = { ...valuesFromExercise(null), name: (params.get('name') ?? '').slice(0, 120) }

  async function onSubmit(input: ExerciseInput) {
    const ex = await create.mutateAsync(input)
    navigate(href(`/train/build/exercises/${ex.id}`), { replace: true })
    window.scrollTo({ top: 0 })
  }

  return (
    <div className="mx-auto max-w-[640px]">
      <BuildTop back="/train/build/exercises" title={t('editor.newTitle')} />
      <ExerciseForm initial={start} submitLabel={t('editor.submitCreate')} onSubmit={onSubmit} pending={create.isPending} />
    </div>
  )
}

function EditExercise({ exerciseId }: { exerciseId: string }) {
  const { t } = useTranslation(['exercises', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const exercise = useExercise(orgId, exerciseId)

  if (exercise.isLoading) return <p className="text-[0.85rem] text-muted">{t('common:loading')}</p>
  if (!exercise.data) {
    return (
      <>
        <BuildTop back="/train/build/exercises" title={t('exercises:list.title')} />
        <SoftCard>
          <p className="text-[0.95rem] leading-[1.6] text-muted">{t('exercises:errors.notFound')}</p>
          <Link to={href('/train/build/exercises')} className={`${QUIET} mt-4`}>{t('common:actions.back')}</Link>
        </SoftCard>
      </>
    )
  }
  return <ExerciseLoaded key={exercise.data.id} exercise={exercise.data} />
}

function ExerciseLoaded({ exercise }: { exercise: Exercise }) {
  const { user } = useAuth()
  const mine = !!user && !!exercise.created_by && exercise.created_by === user.id
  return mine ? <EditLoaded exercise={exercise} /> : <ReadOnlyExercise exercise={exercise} />
}

/** Somebody else's exercise: what it is and how it looks — nothing to change. */
function ReadOnlyExercise({ exercise }: { exercise: Exercise }) {
  const exName = useExerciseName()
  const own = useOwnText()
  const { t } = useTranslation(['exercises', 'common'])
  const { orgId } = useActiveOrg()
  const hasMedia = !!(exercise.media.image || exercise.media.video)
  const urls = useExerciseMediaUrls(orgId, exercise.id, hasMedia)
  const facts = [t(`exercises:movement.${exercise.movement_pattern}`), t(`exercises:loadType.${exercise.load_type}`), ...exercise.equipment.map((e) => t(`exercises:equipment.${e}`))]
  return (
    <div className="mx-auto max-w-[640px]">
      <BuildTop back="/train/build/exercises" title={exName(exercise)} />
      <SoftCard className="space-y-5 overflow-hidden">
        {urls.data?.video ? (
          <DemoVideo src={urls.data.video} poster={urls.data.image} className="mx-auto max-w-[360px]" />
        ) : urls.data?.image ? (
          <img src={urls.data.image} alt="" className="mx-auto w-full max-w-[360px] rounded-control" decoding="async" />
        ) : null}
        <div className="flex flex-wrap gap-1.5">{facts.map((f) => <span key={f} className={FACT}>{f}</span>)}</div>
        {exercise.description ? <p className="whitespace-pre-line text-[0.95rem] leading-[1.65] text-ink">{own.description(exercise.description, exercise.translations)}</p> : null}
        {exercise.video_url ? <p><a href={exercise.video_url} target="_blank" rel="noreferrer" className="break-all text-[0.9rem] font-medium text-accent underline underline-offset-4">{exercise.video_url}</a></p> : null}
      </SoftCard>
      <p className="mt-4 text-[0.9rem] leading-[1.6] text-muted" data-testid="shared-note">{t('exercises:editor.sharedNote')}</p>
    </div>
  )
}

function EditLoaded({ exercise }: { exercise: Exercise }) {
  const { t } = useTranslation(['exercises', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const navigate = useNavigate()
  const update = useUpdateExercise(orgId, exercise.id)
  const remove = useDeleteExercise(orgId)
  const upload = useUploadExerciseMedia(orgId, exercise.id)
  const removeMedia = useRemoveExerciseMedia(orgId, exercise.id)
  const hasMedia = !!(exercise.media.image || exercise.media.video)
  const urls = useExerciseMediaUrls(orgId, exercise.id, hasMedia)
  const [confirming, setConfirming] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const mediaBusy = upload.isPending || removeMedia.isPending

  // The autosave draft: the form emits every change here (null while invalid); the engine
  // debounces, dedupes and flushes on blur/unmount. `suspendedRef` silences the exit flush after
  // a delete — a PATCH after the DELETE would only 404.
  const draftRef = useRef<ExerciseInput | null>(toExerciseInput(valuesFromExercise(exercise)))
  const suspendedRef = useRef(false)
  const autosave = useAutosave<ExerciseInput>({
    serialize: () => (suspendedRef.current ? null : draftRef.current),
    save: async (input) => { await update.mutateAsync(input) },
    initial: toExerciseInput(valuesFromExercise(exercise)),
  })

  async function onDelete() {
    setDeleteError(null)
    try {
      await remove.mutateAsync(exercise.id)
      suspendedRef.current = true
      navigate(href('/train/build/exercises'), { replace: true })
    } catch (err) {
      setDeleteError(err instanceof ApiError && err.code === 'exercise_in_use' ? t('exercises:errors.inUse') : apiErrorText(err))
      setConfirming(false)
    }
  }

  return (
    <div className="mx-auto max-w-[640px]">
      <BuildTop back="/train/build/exercises" title={exercise.name} status={<SaveStatusChip status={autosave.status} onRetry={autosave.retry} />} />
      <ExerciseForm
        key={exercise.id}
        initial={valuesFromExercise(exercise)}
        autosave={{
          onDraft: (input) => { draftRef.current = input; autosave.schedule() },
          onBlur: () => { void autosave.flush() },
        }}
        mediaSlots={
          <div className="space-y-6">
            <MediaSlot
              kind="image"
              current={exercise.media.image}
              url={urls.data?.image}
              busy={mediaBusy}
              label={t('exercises:media.image')}
              hint={t('exercises:media.imageHint')}
              inputId="exMedia-image"
              onUpload={async (file) => { await upload.mutateAsync({ kind: 'image', file }) }}
              onRemove={async () => { await removeMedia.mutateAsync('image') }}
            />
            <MediaSlot
              kind="video"
              current={exercise.media.video}
              url={urls.data?.video}
              busy={mediaBusy}
              label={t('exercises:media.video')}
              hint={t('exercises:media.videoHint')}
              inputId="exMedia-video"
              onUpload={async (file) => { await upload.mutateAsync({ kind: 'video', file }) }}
              onRemove={async () => { await removeMedia.mutateAsync('video') }}
            />
          </div>
        }
      />

      <section className="mt-10 space-y-3" data-testid="exercise-delete">
        {deleteError ? <p role="alert" className="text-[0.9rem] text-danger">{deleteError}</p> : null}
        {confirming ? (
          <SoftCard className="space-y-4">
            <p className="text-[0.95rem] leading-[1.6] text-ink">{t('exercises:editor.deleteConfirm', { name: exercise.name })}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={DANGER_SMALL} onClick={() => void onDelete()} disabled={remove.isPending}>{t('exercises:editor.delete')}</button>
              <button type="button" className={QUIET_SMALL} onClick={() => setConfirming(false)}>{t('common:actions.cancel')}</button>
            </div>
          </SoftCard>
        ) : (
          <button type="button" className={`${QUIET} w-full`} onClick={() => setConfirming(true)}>{t('exercises:editor.deleteExercise')}</button>
        )}
      </section>
    </div>
  )
}
