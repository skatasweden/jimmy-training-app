import { useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { draftFromRow, rowFromDraft, validateDraft, type RowDraft } from '@/lib/prescription'
import { apiErrorText } from '@/lib/api-errors'
import { useCreateWorkout, useDeleteWorkout, useDuplicateWorkout, useRemoveWorkoutCover, useReplaceWorkoutRows, useUpdateWorkout, useUploadWorkoutCover, useWorkout, type Workout, type WorkoutInput, type WorkoutRowInput } from '@/hooks/useWorkouts'
import { combineStatus, useAutosave } from '@/hooks/useAutosave'
import { BackLink } from '@/components/ui/BackLink'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { SaveStatusChip } from '@/components/ui/SaveStatusChip'
import { MediaSlot } from '@/components/media/MediaSlot'
import { toWorkoutInput, validateWorkoutValues, valuesFromWorkout, WorkoutMetaFields, type WorkoutFieldError, type WorkoutFormValues } from './WorkoutForm'
import { WorkoutRowsBuilder } from './WorkoutRowsBuilder'

/**
 * `/coach/workouts/new` (name → POST → lands on the editor) and `/coach/workouts/:workoutId`
 * (the builder: meta fields + rows). The editor autosaves (spec 2026-08-28 D1): meta PATCHes on a
 * 1 s debounce, rows PUT on a 2 s debounce, structural row changes save immediately, everything
 * flushes on blur/unmount. Duplicate + soft delete in the header, inline confirm — never a modal.
 */
export function WorkoutEditorPage() {
  const { workoutId } = useParams<{ workoutId: string }>()
  const isNew = !workoutId || workoutId === 'new'
  return isNew ? <CreateWorkout /> : <EditWorkout workoutId={workoutId} />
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
      <PageHeader title={t('workouts:editor.newTitle')} actions={<BackLink fallbackTo="/coach/workouts" />} />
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
        <PageHeader title={t('workouts:list.title')} actions={<BackLink fallbackTo="/coach/workouts" />} />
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
  const [confirming, setConfirming] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  // Two autosave engines — meta (PATCH, 1 s) and rows (PUT full list, 2 s; structural changes
  // flush immediately). `suspendedRef` silences the exit flush after delete. Rows: `sentKeysRef`
  // remembers which draft keys produced the in-flight payload so the server's canonical rows can
  // be adopted (new rows get their ids) without clobbering edits made while the save ran.
  const suspendedRef = useRef(false)
  const metaRef = useRef<WorkoutInput | null>(toWorkoutInput(valuesFromWorkout(workout)))
  const metaSave = useAutosave<WorkoutInput>({
    serialize: () => (suspendedRef.current ? null : metaRef.current),
    save: async (input) => { await update.mutateAsync(input) },
    initial: toWorkoutInput(valuesFromWorkout(workout)),
  })

  const draftsRef = useRef<RowDraft[]>(drafts)
  const sentKeysRef = useRef<string[]>([])
  const rowsSave = useAutosave<WorkoutRowInput[]>({
    serialize: () => {
      if (suspendedRef.current) return null
      const ds = draftsRef.current
      for (const d of ds) if (validateDraft(d)) return null
      sentKeysRef.current = ds.map((d) => d.key)
      return ds.map(rowFromDraft)
    },
    save: async (rows) => {
      const w = await replaceRows.mutateAsync(rows)
      const keys = sentKeysRef.current
      const adopt = (d: RowDraft): RowDraft => {
        const i = keys.indexOf(d.key)
        const sr = i >= 0 ? w.rows[i] : undefined
        return sr && !d.id ? { ...d, key: sr.id, id: sr.id } : d
      }
      draftsRef.current = draftsRef.current.map(adopt)
      setDrafts((prev) => prev.map(adopt))
      if (draftsRef.current.every((d) => !validateDraft(d))) rowsSave.reseed(draftsRef.current.map(rowFromDraft))
    },
    delayMs: 2000,
    initial: workout.rows.map(draftFromRow).map(rowFromDraft),
  })
  const status = combineStatus(metaSave.status, rowsSave.status)

  function onValues(v: WorkoutFormValues) {
    setValues(v)
    const err = validateWorkoutValues(v, t)
    setError(err)
    metaRef.current = err ? null : toWorkoutInput(v)
    metaSave.schedule()
  }
  function onDrafts(next: RowDraft[], opts?: { structural?: boolean }) {
    setDrafts(next)
    draftsRef.current = next
    const errs: Record<string, string> = {}
    for (const d of next) {
      const k = validateDraft(d)
      if (k) errs[d.key] = t(`workouts:errors.${k}`)
    }
    setRowErrors(errs)
    if (opts?.structural) void rowsSave.flush()
    else rowsSave.schedule()
  }
  function flushAll() {
    void metaSave.flush()
    void rowsSave.flush()
  }

  async function onDelete() {
    setActionError(null)
    try {
      await remove.mutateAsync(workout.id)
      suspendedRef.current = true
      navigate(href('/coach/workouts'), { replace: true })
    } catch (err) {
      setActionError(apiErrorText(err))
      setConfirming(false)
    }
  }

  async function onDuplicate() {
    setActionError(null)
    try {
      // The copy is made from server state — flush local edits first so they are part of it.
      await Promise.all([metaSave.flush(), rowsSave.flush()])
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
            <SaveStatusChip status={status} onRetry={flushAll} />
            <BackLink fallbackTo="/coach/workouts" />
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

      <form onSubmit={(e: FormEvent) => { e.preventDefault(); flushAll() }} onBlur={flushAll} className="space-y-10" noValidate>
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
        <WorkoutRowsBuilder
          orgId={orgId}
          drafts={drafts}
          onChange={onDrafts}
          errors={rowErrors}
          exerciseHref={(exerciseId) => href(`/coach/exercises/${exerciseId}`)}
          linkState={{ from: { label: workout.name, to: `/coach/workouts/${workout.id}` } }}
        />
        {error && error.field === null ? <p role="alert" className="text-[0.85rem] text-danger">{error.text}</p> : null}
      </form>
    </div>
  )
}
