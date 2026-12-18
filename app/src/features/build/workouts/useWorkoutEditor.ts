import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { draftFromRow, rowFromDraft, validateDraft, type RowDraft } from '@/lib/prescription'
import { useDeleteWorkout, useDuplicateWorkout, useRemoveWorkoutCover, useReplaceWorkoutRows, useUpdateWorkout, useUploadWorkoutCover, type Workout, type WorkoutInput, type WorkoutRowInput } from '@/hooks/useWorkouts'
import { combineStatus, useAutosave, type AutosaveStatus } from '@/hooks/useAutosave'
import { toWorkoutInput, validateWorkoutValues, valuesFromWorkout, type WorkoutFieldError, type WorkoutFormValues } from './WorkoutForm'

export interface WorkoutEditor {
  workout: Workout
  values: WorkoutFormValues
  drafts: RowDraft[]
  /** The meta form's error (name, duration …). */
  error: WorkoutFieldError | null
  /** Per-row error text keyed by draft key (validateDraft). */
  rowErrors: Record<string, string>
  status: AutosaveStatus
  /** Meta fields changed → PATCH on a 1 s debounce. */
  onValues: (v: WorkoutFormValues) => void
  /** Rows changed → PUT on a 2 s debounce; `structural` (add/remove/reorder/group/swap) saves at once. */
  onDrafts: (next: RowDraft[], opts?: { structural?: boolean }) => void
  /** Save everything now (blur, retry); resolves to how it ended (worst of meta and rows). */
  flushAll: () => Promise<AutosaveStatus>
  /** Soft delete, then back to the list. false = it failed (`actionError` says why). */
  onDelete: () => Promise<boolean>
  /** Flush, copy on the server, open the copy. */
  onDuplicate: () => Promise<void>
  actionError: string | null
  deleting: boolean
  duplicating: boolean
  cover: {
    busy: boolean
    upload: (file: Blob) => Promise<void>
    remove: () => Promise<void>
  }
}

/**
 * THE workout editor's state and its two autosave engines (spec 2026-08-28 D1; extracted
 * 2026-12-18 so the phone page and the desktop studio share one write path — spec 2026-12-18
 * §10.1). Meta PATCHes on a 1 s debounce, rows PUT the whole list on a 2 s debounce, structural
 * row changes save at once, and everything flushes on blur and on unmount.
 *
 * Rows: each payload remembers which draft keys produced it, so the server's
 * canonical rows can be adopted — a new row gets its server `id` — without clobbering edits made
 * while the save ran. The local `key` is kept (§10.2): selection, the open row and the library's
 * anchor are keyed by it and must survive the save.
 */
export function useWorkoutEditor(workout: Workout): WorkoutEditor {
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
  const [actionError, setActionError] = useState<string | null>(null)

  // `suspendedRef` silences the exit flush after delete.
  const suspendedRef = useRef(false)
  const metaRef = useRef<WorkoutInput | null>(toWorkoutInput(valuesFromWorkout(workout)))
  const metaSave = useAutosave<WorkoutInput>({
    serialize: () => (suspendedRef.current ? null : metaRef.current),
    save: async (input) => { await update.mutateAsync(input) },
    initial: toWorkoutInput(valuesFromWorkout(workout)),
  })

  const draftsRef = useRef<RowDraft[]>(drafts)
  // The draft keys behind each payload. serialize() must stay side-effect free — the autosave
  // engine also calls it as a validity check while a save is in flight — so the keys travel with
  // the payload object itself and save() reads exactly the keys of the rows it sent.
  const payloadKeysRef = useRef(new WeakMap<WorkoutRowInput[], string[]>())
  const rowsSave = useAutosave<WorkoutRowInput[]>({
    serialize: () => {
      if (suspendedRef.current) return null
      const ds = draftsRef.current
      for (const d of ds) if (validateDraft(d)) return null
      const rows = ds.map(rowFromDraft)
      payloadKeysRef.current.set(rows, ds.map((d) => d.key))
      return rows
    },
    save: async (rows) => {
      const w = await replaceRows.mutateAsync(rows)
      const keys = payloadKeysRef.current.get(rows) ?? []
      const adopt = (d: RowDraft): RowDraft => {
        const i = keys.indexOf(d.key)
        const sr = i >= 0 ? w.rows[i] : undefined
        return sr && !d.id ? { ...d, id: sr.id } : d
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
  function flushAll(): Promise<AutosaveStatus> {
    return Promise.all([metaSave.flush(), rowsSave.flush()]).then(([a, b]) => combineStatus(a, b))
  }

  async function onDelete(): Promise<boolean> {
    setActionError(null)
    try {
      await remove.mutateAsync(workout.id)
      suspendedRef.current = true
      navigate(href('/train/build/workouts'), { replace: true })
      return true
    } catch (err) {
      setActionError(apiErrorText(err))
      return false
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

  return {
    workout,
    values,
    drafts,
    error,
    rowErrors,
    status,
    onValues,
    onDrafts,
    flushAll,
    onDelete,
    onDuplicate,
    actionError,
    deleting: remove.isPending,
    duplicating: duplicate.isPending,
    cover: {
      busy: uploadCover.isPending || removeCover.isPending,
      upload: async (file) => { await uploadCover.mutateAsync(file) },
      remove: async () => { await removeCover.mutateAsync() },
    },
  }
}
