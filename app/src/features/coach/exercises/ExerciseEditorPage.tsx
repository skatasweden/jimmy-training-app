import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import {
  useCreateExercise, useDeleteExercise, useExercise, useExerciseMediaUrls, useRemoveExerciseMedia, useUpdateExercise, useUploadExerciseMedia,
  type Exercise, type ExerciseInput,
} from '@/hooks/useExercises'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { ExerciseForm, valuesFromExercise } from './ExerciseForm'
import { MediaSlot } from '@/components/media/MediaSlot'

/**
 * `/coach/exercises/new` and `/coach/exercises/:exerciseId` — ONE editor. Create → POST → lands on
 * the edit URL (media needs an id). Edit → PATCH on save, media slots upload immediately, soft
 * delete behind an inline confirm (ghost → danger, never a modal).
 */
export function ExerciseEditorPage() {
  const { exerciseId } = useParams<{ exerciseId: string }>()
  const isNew = !exerciseId || exerciseId === 'new'
  return isNew ? <CreateExercise /> : <EditExercise exerciseId={exerciseId} />
}

function BackLink() {
  const { t } = useTranslation('common')
  const href = useOrgHref()
  return <Link to={href('/coach/exercises')} className="link-arrow">{t('actions.back')}</Link>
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
      <PageHeader title={t('editor.newTitle')} actions={<BackLink />} />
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
  if (exercise.isError || !exercise.data) {
    return (
      <>
        <PageHeader title={t('exercises:list.title')} actions={<BackLink />} />
        <EmptyState text={t('exercises:errors.notFound')} action={<Link to={href('/coach/exercises')} className={buttonClass({ variant: 'ghost' })}>{t('common:actions.back')}</Link>} />
      </>
    )
  }
  return <EditLoaded exercise={exercise.data} />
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
  const [saved, setSaved] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const mediaBusy = upload.isPending || removeMedia.isPending

  async function onSubmit(input: ExerciseInput) {
    setSaved(false)
    await update.mutateAsync(input)
    setSaved(true)
  }

  async function onDelete() {
    setDeleteError(null)
    try {
      await remove.mutateAsync(exercise.id)
      navigate(href('/coach/exercises'), { replace: true })
    } catch (err) {
      setDeleteError(apiErrorText(err))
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
            <BackLink />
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
        submitLabel={t('exercises:editor.submitSave')}
        onSubmit={onSubmit}
        pending={update.isPending}
        savedHint={saved ? t('exercises:editor.saved') : null}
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
