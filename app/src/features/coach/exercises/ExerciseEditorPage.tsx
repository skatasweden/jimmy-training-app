import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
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
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { SaveStatusChip } from '@/components/ui/SaveStatusChip'
import { BackLink } from '@/components/ui/BackLink'
import { ExerciseForm, toExerciseInput, valuesFromExercise } from './ExerciseForm'
import { MediaSlot } from '@/components/media/MediaSlot'
import { DemoVideo } from '@/components/media/DemoVideo'

/**
 * `/coach/exercises/new` and `/coach/exercises/:exerciseId` — ONE editor over the shared exercise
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

  async function onSubmit(input: ExerciseInput) {
    const ex = await create.mutateAsync(input)
    navigate(href(`/coach/exercises/${ex.id}`), { replace: true })
    window.scrollTo({ top: 0 })
  }

  return (
    <div className="max-w-[720px]">
      <PageHeader title={t('editor.newTitle')} actions={<BackLink fallbackTo="/coach/exercises" />} />
      <ExerciseForm initial={valuesFromExercise(null)} submitLabel={t('editor.submitCreate')} onSubmit={onSubmit} pending={create.isPending} />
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
        <PageHeader title={t('exercises:list.title')} actions={<BackLink fallbackTo="/coach/exercises" />} />
        <EmptyState text={t('exercises:errors.notFound')} action={<Link to={href('/coach/exercises')} className={buttonClass({ variant: 'ghost' })}>{t('common:actions.back')}</Link>} />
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
  const { t } = useTranslation(['exercises', 'common'])
  const { orgId } = useActiveOrg()
  const hasMedia = !!(exercise.media.image || exercise.media.video)
  const urls = useExerciseMediaUrls(orgId, exercise.id, hasMedia)
  return (
    <div className="max-w-[720px]">
      <PageHeader eyebrow={exercise.slug} title={exercise.name} actions={<BackLink fallbackTo="/coach/exercises" />} />
      <p className="mb-6 max-w-[56ch] text-[0.9rem] leading-[1.6] text-muted" data-testid="shared-note">{t('exercises:editor.sharedNote')}</p>
      {exercise.description ? <p className="mb-6 max-w-[56ch] whitespace-pre-line text-[0.95rem] leading-[1.65]">{exercise.description}</p> : null}
      <p className="mb-6 font-mono text-[0.82rem] tracking-[0.04em] text-faint">
        {[t(`exercises:movement.${exercise.movement_pattern}`), t(`exercises:loadType.${exercise.load_type}`), ...exercise.equipment.map((e) => t(`exercises:equipment.${e}`))].join(' · ')}
      </p>
      {urls.data?.video ? (
        <DemoVideo src={urls.data.video} poster={urls.data.image} className="mb-6 max-w-[420px]" />
      ) : urls.data?.image ? (
        <img src={urls.data.image} alt="" className="mb-6 max-w-[360px] rounded border border-line" decoding="async" />
      ) : null}
      {exercise.video_url ? <p><a href={exercise.video_url} target="_blank" rel="noreferrer" className="link-arrow text-[0.9rem]">{exercise.video_url}</a></p> : null}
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
      navigate(href('/coach/exercises'), { replace: true })
    } catch (err) {
      setDeleteError(err instanceof ApiError && err.code === 'exercise_in_use' ? t('exercises:errors.inUse') : apiErrorText(err))
      setConfirming(false)
    }
  }

  return (
    <div className="max-w-[720px]">
      <PageHeader
        eyebrow={exercise.slug}
        title={exercise.name}
        actions={
          <>
            <SaveStatusChip status={autosave.status} onRetry={autosave.retry} />
            <BackLink fallbackTo="/coach/exercises" />
            {confirming ? (
              <>
                <Button variant="danger" onClick={() => void onDelete()} loading={remove.isPending}>{t('exercises:editor.delete')}</Button>
                <Button variant="ghost" onClick={() => setConfirming(false)}>{t('common:actions.cancel')}</Button>
              </>
            ) : (
              <Button variant="ghost" onClick={() => setConfirming(true)}>{t('exercises:editor.delete')}</Button>
            )}
          </>
        }
      />
      {confirming ? <p className="mb-6 text-[0.9rem] text-muted">{t('exercises:editor.deleteConfirm', { name: exercise.name })}</p> : null}
      {deleteError ? <p role="alert" className="mb-6 text-[0.85rem] text-danger">{deleteError}</p> : null}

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
    </div>
  )
}
