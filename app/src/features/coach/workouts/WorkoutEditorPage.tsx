import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { draftFromRow, rowFromDraft, validateDraft, type RowDraft } from '@/lib/prescription'
import { apiErrorText } from '@/lib/api-errors'
import { useCreateWorkout, useDeleteWorkout, useDuplicateWorkout, useRemoveWorkoutCover, useReplaceWorkoutRows, useUpdateWorkout, useUploadWorkoutCover, useWorkout, type Workout } from '@/hooks/useWorkouts'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { MediaSlot } from '@/components/media/MediaSlot'
import { toWorkoutInput, validateWorkoutValues, valuesFromWorkout, WorkoutMetaFields, type WorkoutFieldError, type WorkoutFormValues } from './WorkoutForm'
import { WorkoutRowsBuilder } from './WorkoutRowsBuilder'

/**
 * `/coach/workouts/new` (name → POST → lands on the editor) and `/coach/workouts/:workoutId`
 * (the builder: meta fields + rows, ONE "Spara" that PATCHes the meta and PUTs the row list;
 * duplicate + soft delete in the header, inline confirm — never a modal).
 */
export function WorkoutEditorPage() {
  const { workoutId } = useParams<{ workoutId: string }>()
  const isNew = !workoutId || workoutId === 'new'
  return isNew ? <CreateWorkout /> : <EditWorkout workoutId={workoutId} />
}

function BackLink() {
  const { t } = useTranslation('common')
  const href = useOrgHref()
  return <Link to={href('/coach/workouts')} className="link-arrow">{t('actions.back')}</Link>
}

function CreateWorkout() {
  const { t } = useTranslation(['workouts', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const navigate = useNavigate()
  const create = useCreateWorkout(orgId)
  const [values, setValues] = useState<WorkoutFormValues>(valuesFromWorkout(null))
  const [error, setError] = useState<WorkoutFieldError | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const v = validateWorkoutValues(values, t)
    setError(v)
    if (v) return
    try {
      const w = await create.mutateAsync(toWorkoutInput(values))
      navigate(href(`/coach/workouts/${w.id}`), { replace: true })
      window.scrollTo({ top: 0 })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_name') setError({ field: 'name', text: t('workouts:errors.invalidName') })
      else setError({ field: null, text: apiErrorText(err) })
    }
  }

  return (
    <div className="max-w-[720px]">
      <PageHeader title={t('workouts:editor.newTitle')} actions={<BackLink />} />
      <form onSubmit={submit} className="space-y-8" noValidate>
        <WorkoutMetaFields values={values} onChange={setValues} error={error} compact />
        <div className="flex flex-wrap items-center justify-end gap-4 border-t border-line pt-6">
          {error && error.field === null ? <p role="alert" className="mr-auto text-[0.85rem] text-danger">{error.text}</p> : null}
          <Button type="submit" variant="primary" loading={create.isPending}>{t('workouts:editor.submitCreate')}</Button>
        </div>
      </form>
    </div>
  )
}

function EditWorkout({ workoutId }: { workoutId: string }) {
  const { t } = useTranslation(['workouts', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const workout = useWorkout(orgId, workoutId)

  if (workout.isLoading) return <p className="text-[0.85rem] text-muted">{t('common:loading')}</p>
  if (workout.isError || !workout.data) {
    return (
      <>
        <PageHeader title={t('workouts:list.title')} actions={<BackLink />} />
        <EmptyState text={t('workouts:errors.notFound')} action={<Link to={href('/coach/workouts')} className={buttonClass({ variant: 'ghost' })}>{t('common:actions.back')}</Link>} />
      </>
    )
  }
  return <EditLoaded key={workout.data.id} workout={workout.data} />
}

export function EditLoaded({ workout }: { workout: Workout }) {
  const { t } = useTranslation(['workouts', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const navigate = useNavigate()
  const update = useUpdateWorkout(orgId, workout.id)
  const replaceRows = useReplaceWorkoutRows(orgId, workout.id)
  const remove = useDeleteWorkout(orgId)
  const duplicate = useDuplicateWorkout(orgId)
  const uploadCover = useUploadWorkoutCover(orgId, workout.id)
  const removeCover = useRemoveWorkoutCover(orgId, workout.id)

  const [values, setValues] = useState<WorkoutFormValues>(() => valuesFromWorkout(workout))
  const [drafts, setDrafts] = useState<RowDraft[]>(() => workout.rows.map(draftFromRow))
  const [error, setError] = useState<WorkoutFieldError | null>(null)
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({})
  const [saved, setSaved] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const pending = update.isPending || replaceRows.isPending

  function onValues(v: WorkoutFormValues) { setValues(v); setDirty(true); setSaved(false) }
  function onDrafts(d: RowDraft[]) { setDrafts(d); setDirty(true); setSaved(false) }

  async function save(e: FormEvent) {
    e.preventDefault()
    setSaved(false)
    setActionError(null)
    const metaErr = validateWorkoutValues(values, t)
    const errs: Record<string, string> = {}
    for (const d of drafts) {
      const k = validateDraft(d)
      if (k) errs[d.key] = t(`workouts:errors.${k}`)
    }
    setError(metaErr)
    setRowErrors(errs)
    if (metaErr || Object.keys(errs).length > 0) return
    try {
      await update.mutateAsync(toWorkoutInput(values))
      const w = await replaceRows.mutateAsync(drafts.map(rowFromDraft))
      // adopt the server's canonical rows (new rows now carry ids) — same order, keys become ids
      setDrafts(w.rows.map(draftFromRow))
      setValues(valuesFromWorkout(w))
      setDirty(false)
      setSaved(true)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_name') setError({ field: 'name', text: t('workouts:errors.invalidName') })
      else if (err instanceof ApiError && err.code === 'invalid_est_duration_min') setError({ field: 'est_duration_min', text: t('workouts:errors.invalidDuration') })
      else if (err instanceof ApiError && err.code === 'invalid_exercise') setActionError(t('workouts:errors.invalidExercise'))
      else setActionError(apiErrorText(err))
    }
  }

  async function onDelete() {
    setActionError(null)
    try {
      await remove.mutateAsync(workout.id)
      navigate(href('/coach/workouts'), { replace: true })
    } catch (err) {
      setActionError(apiErrorText(err))
      setConfirming(false)
    }
  }

  async function onDuplicate() {
    setActionError(null)
    try {
      const copy = await duplicate.mutateAsync(workout.id)
      navigate(href(`/coach/workouts/${copy.id}`))
      window.scrollTo({ top: 0 })
    } catch (err) {
      setActionError(apiErrorText(err))
    }
  }

  return (
    <div className="max-w-[860px]">
      <PageHeader
        eyebrow={workout.slug}
        title={workout.name}
        actions={
          <>
            <BackLink />
            {confirming ? (
              <>
                <Button variant="danger" onClick={() => void onDelete()} loading={remove.isPending}>{t('workouts:editor.delete')}</Button>
                <Button variant="ghost" onClick={() => setConfirming(false)}>{t('common:actions.cancel')}</Button>
              </>
            ) : (
              <>
                <Button variant="ghost" onClick={() => void onDuplicate()} loading={duplicate.isPending}>{t('workouts:editor.duplicate')}</Button>
                <Button variant="ghost" onClick={() => setConfirming(true)}>{t('workouts:editor.delete')}</Button>
              </>
            )}
          </>
        }
      />
      {confirming ? <p className="mb-6 text-[0.9rem] text-muted">{t('workouts:editor.deleteConfirm', { name: workout.name })}</p> : null}
      {actionError ? <p role="alert" className="mb-6 text-[0.85rem] text-danger">{actionError}</p> : null}

      <form onSubmit={save} className="space-y-10" noValidate>
        <WorkoutMetaFields values={values} onChange={onValues} error={error} />
        <section className="space-y-5">
          <p className="eyebrow">{t('common:media.coverSection')}</p>
          <MediaSlot
            kind="image"
            current={workout.cover}
            url={workout.cover_url}
            busy={uploadCover.isPending || removeCover.isPending}
            label={t('common:media.cover')}
            hint={t('common:media.coverHint')}
            inputId="workoutCover"
            onUpload={async (file) => { await uploadCover.mutateAsync(file) }}
            onRemove={async () => { await removeCover.mutateAsync() }}
          />
        </section>
        <WorkoutRowsBuilder orgId={orgId} drafts={drafts} onChange={onDrafts} errors={rowErrors} />
        <div className="flex flex-wrap items-center justify-end gap-4 border-t border-line pt-6">
          {error && error.field === null ? <p role="alert" className="mr-auto text-[0.85rem] text-danger">{error.text}</p> : null}
          {!error && saved ? <p className="mr-auto text-[0.85rem] text-muted">{t('workouts:editor.saved')}</p> : null}
          {!error && !saved && dirty ? <p className="mr-auto font-mono text-[0.75rem] uppercase tracking-[0.12em] text-faint">{t('workouts:rows.unsaved')}</p> : null}
          <Button type="submit" variant="primary" loading={pending}>{t('workouts:editor.submitSave')}</Button>
        </div>
      </form>
    </div>
  )
}
