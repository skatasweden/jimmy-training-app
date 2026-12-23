import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { draftFromRow, rowFromDraft, validateDraft, type RowDraft } from '@/lib/prescription'
import { apiErrorText } from '@/lib/api-errors'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useCreateWorkout, useDeleteWorkout, useDuplicateWorkout, useRemoveWorkoutCover, useReplaceWorkoutRows, useUpdateWorkout, useUploadWorkoutCover, useWorkout, type Workout, type WorkoutBlocks, type WorkoutInput, type WorkoutRowsInput } from '@/hooks/useWorkouts'
import { combineStatus, useAutosave } from '@/hooks/useAutosave'
import { SaveStatusChip } from '@/components/ui/SaveStatusChip'
import { Sheet } from '@/components/ui/Sheet'
import { SoftCard } from '@/components/soft/SoftCard'
import { DANGER_SMALL, PRIMARY, QUIET, QUIET_ICON, QUIET_SMALL } from '@/components/soft/soft'
import { BuildTop, MoreIcon, SectionHead } from '../ui'
import { MediaSlot } from '@/components/media/MediaSlot'
import { toWorkoutInput, validateWorkoutValues, valuesFromWorkout, WorkoutMetaFields, type WorkoutFieldError, type WorkoutFormValues } from './WorkoutForm'
import { WorkoutRowsBuilder } from './WorkoutRowsBuilder'
import { BlockFormats, blocksInUse } from './BlockFormats'

/**
 * `/train/build/workouts/new` (name → POST → lands on the editor) and `/train/build/workouts/:workoutId`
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
      navigate(href(`/train/build/workouts/${w.id}`), { replace: true })
      window.scrollTo({ top: 0 })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_name') setError({ field: 'name', text: t('workouts:errors.invalidName') })
      else setError({ field: null, text: apiErrorText(err) })
    }
  }

  return (
    <div className="mx-auto max-w-[640px]">
      <BuildTop back="/train/build/workouts" title={t('workouts:editor.newTitle')} />
      <form onSubmit={submit} className="space-y-4" noValidate>
        <SoftCard>
          <WorkoutMetaFields values={values} onChange={setValues} error={error} compact />
        </SoftCard>
        {error && error.field === null ? <p role="alert" className="text-[0.9rem] text-danger">{error.text}</p> : null}
        <button type="submit" className={PRIMARY} disabled={create.isPending}>{t('workouts:editor.submitCreate')}</button>
      </form>
    </div>
  )
}

function EditWorkout({ workoutId }: { workoutId: string }) {
  const { t } = useTranslation(['workouts', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const workout = useWorkout(orgId, workoutId, { fresh: true })

  if (workout.isLoading) return <p className="text-[0.85rem] text-muted">{t('common:loading')}</p>
  if (!workout.data) {
    return (
      <>
        <BuildTop back="/train/build/workouts" title={t('workouts:list.title')} />
        <SoftCard>
          <p className="text-[0.95rem] leading-[1.6] text-muted">{t('workouts:errors.notFound')}</p>
          <Link to={href('/train/build/workouts')} className={`${QUIET} mt-4`}>{t('common:actions.back')}</Link>
        </SoftCard>
      </>
    )
  }
  return <EditLoaded key={workout.data.id} workout={workout.data} reload={async () => (await workout.refetch({ throwOnError: true })).data!} />
}

/** The label of the field a refused save is about, by the server's code (server/workout/validate.ts, prescription.ts, blocks.ts). */
const FIELD_OF: Record<string, string> = {
  invalid_set_target: 'rows.target', invalid_load: 'rows.load', invalid_sets: 'rows.setCount', invalid_rpe: 'rows.rpe', invalid_rir: 'rows.rir', invalid_rest: 'rows.rest',
  invalid_tempo: 'rows.tempo', invalid_notes: 'rows.notes', invalid_blocks: 'wod.builder.title', invalid_tags: 'fields.tags', invalid_description: 'fields.description',
}

/** What the server has, to tell a change made somewhere else (an AI, another device) from the answer to our own save. */
const metaOf = (w: Workout) => JSON.stringify(toWorkoutInput(valuesFromWorkout(w)))
const rowsOf = (w: Workout) => JSON.stringify([w.rows, w.blocks ?? {}])

function EditLoaded({ workout, reload }: { workout: Workout; reload: () => Promise<Workout> }) {
  const { t } = useTranslation(['workouts', 'common'])
  const exName = useExerciseName()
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
  const [blocks, setBlocks] = useState<WorkoutBlocks>(workout.blocks ?? {})
  const error = validateWorkoutValues(values, t)
  const rowErrors: Record<string, string> = {}
  for (const d of drafts) {
    const k = validateDraft(d)
    if (k) rowErrors[d.key] = t(`workouts:errors.${k}`)
  }
  const [confirming, setConfirming] = useState(false)
  const [menu, setMenu] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  // Two autosave engines — meta (PATCH, 1 s) and rows (PUT full list, 2 s; structural changes
  // flush immediately). `suspendedRef` silences the exit flush after delete. New rows get their
  // ids from the answer, without clobbering edits made while the save ran; a draft's `key` never
  // changes, so an open sheet stays open.
  const suspendedRef = useRef(false)
  const seenMeta = useRef(metaOf(workout))
  const seenRows = useRef(rowsOf(workout))
  const metaRef = useRef<WorkoutInput | null>(toWorkoutInput(valuesFromWorkout(workout)))
  const metaSave = useAutosave<WorkoutInput>({
    serialize: () => (suspendedRef.current ? null : metaRef.current),
    save: async (input) => { seenMeta.current = metaOf(await update.mutateAsync(input)) },
    initial: toWorkoutInput(valuesFromWorkout(workout)),
  })

  const draftsRef = useRef<RowDraft[]>(drafts)
  const blocksRef = useRef<WorkoutBlocks>(blocks)
  // the formats go with the rows (one atomic call) as soon as the workout has, or has had, any
  const hasBlocksRef = useRef(Object.keys(blocks).length > 0)
  const rowsInput = (ds: RowDraft[]): WorkoutRowsInput => ({ rows: ds.map(rowFromDraft), ...(hasBlocksRef.current ? { blocks: blocksInUse(blocksRef.current, ds) } : {}) })
  const rowsSave = useAutosave<WorkoutRowsInput>({
    serialize: () => {
      if (suspendedRef.current) return null
      const ds = draftsRef.current
      for (const d of ds) if (validateDraft(d)) return null
      return rowsInput(ds)
    },
    save: async (input) => {
      const sent = draftsRef.current // what `input` was made of: edits made from here on are not in the answer
      try {
        const w = await replaceRows.mutateAsync(input)
        seenRows.current = rowsOf(w)
        const ids = new Map(sent.map((d, i) => [d.key, w.rows[i]?.id]))
        const adopt = (d: RowDraft): RowDraft => (d.id || !ids.get(d.key) ? d : { ...d, id: ids.get(d.key) })
        rowsSave.reseed({ ...input, rows: sent.map(adopt).map(rowFromDraft) })
        draftsRef.current = draftsRef.current.map(adopt)
        setDrafts((prev) => prev.map(adopt))
      } catch (err) {
        // The rows were replaced somewhere else: ours can never be saved again, so show the new ones and say so.
        if (!(err instanceof ApiError && err.code === 'invalid_row_id')) throw err
        takeRows(await reload())
        setActionError(t('workouts:editor.changedElsewhere'))
      }
    },
    delayMs: 2000,
    initial: rowsInput(workout.rows.map(draftFromRow)),
  })
  const status = combineStatus(metaSave.status, rowsSave.status)

  function takeRows(w: Workout) {
    seenRows.current = rowsOf(w)
    const keys = new Map(draftsRef.current.map((d) => [d.id, d.key]))
    draftsRef.current = w.rows.map((r) => ({ ...draftFromRow(r), key: keys.get(r.id) ?? r.id }))
    blocksRef.current = w.blocks ?? {}
    if (Object.keys(blocksRef.current).length > 0) hasBlocksRef.current = true
    setDrafts(draftsRef.current)
    setBlocks(blocksRef.current)
    rowsSave.reseed(rowsInput(draftsRef.current))
  }
  // Changed somewhere else and read again (the page opened, the app shown): take it, unless there
  // is something unsaved here.
  useEffect(() => {
    if (metaOf(workout) !== seenMeta.current && metaSave.isClean()) {
      const v = valuesFromWorkout(workout)
      seenMeta.current = metaOf(workout)
      metaRef.current = toWorkoutInput(v)
      setValues(v)
      metaSave.reseed(toWorkoutInput(v))
    }
    if (rowsOf(workout) !== seenRows.current && rowsSave.isClean()) takeRows(workout)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new answer from the server counts
  }, [workout])

  // What stops the save, said at the top too: the row or the field may be far down the page. Last,
  // a value the page let through and the server refused — its answer names the row and the field.
  const nameOf = (d: RowDraft) => exName({ id: d.exercise_id, name: d.exercise?.name ?? '—' })
  const wrong = drafts.find((d) => rowErrors[d.key])
  const refused = rowsSave.status === 'error' ? replaceRows.error : metaSave.status === 'error' ? update.error : null
  let stopped = wrong ? `${nameOf(wrong)}: ${rowErrors[wrong.key]}` : error?.text
  if (!stopped && refused instanceof ApiError && FIELD_OF[refused.code]) {
    const row = /^rows\[(\d+)\]/.exec((refused.body as { message?: string } | undefined)?.message ?? '')
    const d = row ? drafts[Number(row[1])] : undefined
    const field = t(`workouts:${FIELD_OF[refused.code]}`)
    stopped = t('workouts:errors.refused', { field: d ? `${nameOf(d)}, ${field}` : field })
  }

  function onValues(v: WorkoutFormValues) {
    setValues(v)
    metaRef.current = validateWorkoutValues(v, t) ? null : toWorkoutInput(v)
    metaSave.schedule()
  }
  function onDrafts(next: RowDraft[], opts?: { structural?: boolean }) {
    setActionError(null)
    setDrafts(next)
    draftsRef.current = next
    if (opts?.structural) void rowsSave.flush()
    else rowsSave.schedule()
  }
  /** A format was chosen or changed; "Varv" and "lägg en klocka runt" change the rows too. */
  function onBlocks(next: WorkoutBlocks, rows?: RowDraft[]) {
    setBlocks(next)
    blocksRef.current = next
    hasBlocksRef.current = true
    onDrafts(rows ?? draftsRef.current)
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
      navigate(href('/train/build/workouts'), { replace: true })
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
      navigate(href(`/train/build/workouts/${copy.id}`))
      window.scrollTo({ top: 0 })
    } catch (err) {
      setActionError(apiErrorText(err))
    }
  }

  return (
    <div className="mx-auto max-w-[640px]">
      <BuildTop
        back="/train/build/workouts"
        title={values.name.trim() || workout.name}
        status={<SaveStatusChip status={status} onRetry={flushAll} />}
        action={<button type="button" onClick={() => setMenu(true)} aria-haspopup="dialog" aria-label={t('build:menu.workout')} className={QUIET_ICON} data-testid="editor-menu"><MoreIcon /></button>}
      />
      {actionError ?? stopped ? <p role="alert" className="mb-4 text-[0.9rem] text-danger">{actionError ?? stopped}</p> : null}

      <form onSubmit={(e: FormEvent) => { e.preventDefault(); flushAll() }} onBlur={flushAll} className="space-y-8" noValidate>
        <WorkoutRowsBuilder
          orgId={orgId}
          drafts={drafts}
          blocks={blocks}
          onChange={onDrafts}
          errors={rowErrors}
          exerciseHref={(exerciseId) => href(`/train/build/exercises/${exerciseId}`)}
          linkState={{ from: { label: workout.name, to: `/train/build/workouts/${workout.id}` } }}
        />
        <BlockFormats drafts={drafts} blocks={blocks} onChange={onBlocks} />
        <section className="space-y-3" aria-labelledby="woAbout">
          <SectionHead id="woAbout" title={t('build:about.workout')} />
          <SoftCard className="space-y-8">
            <WorkoutMetaFields values={values} onChange={onValues} error={error} />
            <div className="space-y-3">
              <p className="text-[0.95rem] font-medium text-ink">{t('common:media.coverSection')}</p>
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
            </div>
          </SoftCard>
        </section>
      </form>

      {menu ? (
        <Sheet label={values.name.trim() || workout.name} closeLabel={t('common:actions.close')} onClose={() => { setMenu(false); setConfirming(false) }}>
          <div className="mt-4 space-y-2" data-testid="editor-menu-sheet">
            {confirming ? (
              <div className="space-y-4 rounded-control bg-surface p-4">
                <p className="text-[0.95rem] leading-[1.6] text-ink">{t('workouts:editor.deleteConfirm', { name: workout.name })}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={DANGER_SMALL} onClick={() => void onDelete()} disabled={remove.isPending}>{t('workouts:editor.delete')}</button>
                  <button type="button" className={QUIET_SMALL} onClick={() => setConfirming(false)}>{t('common:actions.cancel')}</button>
                </div>
              </div>
            ) : (
              <>
                <button type="button" className={`${QUIET} w-full`} onClick={() => { setMenu(false); void onDuplicate() }} disabled={duplicate.isPending}>{t('workouts:editor.duplicate')}</button>
                <button type="button" className={`${QUIET} w-full text-danger`} onClick={() => setConfirming(true)}>{t('workouts:editor.delete')}</button>
              </>
            )}
          </div>
        </Sheet>
      ) : null}
    </div>
  )
}
