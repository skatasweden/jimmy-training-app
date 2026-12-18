import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { dayFromDraft, draftFromDay, maxPlannedWeek, validateDayDraft, type DayDraft } from '@/lib/program-days'
import { PROGRAM_LIMITS, useDeleteProgram, useDuplicateProgram, usePrograms, useRemoveProgramCover, useReplaceProgramDays, useUpdateProgram, useUploadProgramCover, type Program, type ProgramDayInput, type ProgramInput } from '@/hooks/usePrograms'
import { combineStatus, useAutosave, type AutosaveStatus } from '@/hooks/useAutosave'
import { toProgramInput, validateProgramValues, valuesFromProgram, type ProgramFieldError, type ProgramFormValues } from './ProgramForm'

export interface ProgramEditor {
  program: Program
  values: ProgramFormValues
  drafts: DayDraft[]
  /** The meta form's error (name, length …). */
  error: ProgramFieldError | null
  /** Per-day error text keyed by draft key (validateDayDraft). */
  dayErrors: Record<string, string>
  status: AutosaveStatus
  /** The weeks the grid shows (the length field, clamped). */
  lengthWeeks: number
  /** The mode can change only while the program has no days. */
  modeLocked: boolean
  /** The account's categories in use (the meta form's suggestions). */
  categorySuggestions: string[]
  /** Meta fields changed → PATCH on a 1 s debounce. */
  onValues: (v: ProgramFormValues) => void
  /** Days changed → PUT on a 2 s debounce; `structural` (add/remove/move/duplicate) saves at once. */
  onDrafts: (next: DayDraft[], opts?: { structural?: boolean }) => void
  onLengthWeeks: (n: number) => void
  /** Save everything now (blur, retry). */
  flushAll: () => void
  /** Soft delete, then back to the list. false = it failed (`actionError` says why). */
  onDelete: () => Promise<boolean>
  /** Flush, copy on the server, open the copy. */
  onDuplicate: () => Promise<void>
  /** Publish / unpublish — its own call with its own error, never the autosave. true = done. */
  onShare: (visibility: 'private' | 'public') => Promise<boolean>
  shareBusy: boolean
  shareError: string | null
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
 * THE program editor's state and its two autosave engines (spec 2026-08-28 D1; extracted
 * 2026-12-18 so the phone page and the desktop studio share one write path — spec 2026-12-18
 * §10.1). Meta PATCHes on a 1 s debounce; days PUT the whole list on a 2 s debounce (every days
 * PUT rebuilds follower plan queues, so day text stays off the keystroke path) with structural
 * changes saving at once; the days engine flushes the meta FIRST so "add a week, plan into it"
 * keeps its meta-before-days order. Everything flushes on blur and on unmount.
 *
 * Days: each payload remembers which draft keys produced it, so a new day can
 * adopt its server `id`. The local `key` is kept (§10.2): the studio's selected day and the
 * phone's open day sheet are keyed by it and must survive the save.
 */
export function useProgramEditor(program: Program): ProgramEditor {
  const { t } = useTranslation(['programs', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const navigate = useNavigate()
  const update = useUpdateProgram(orgId, program.id)
  const replaceDays = useReplaceProgramDays(orgId, program.id)
  const remove = useDeleteProgram(orgId)
  const duplicate = useDuplicateProgram(orgId)
  const uploadCover = useUploadProgramCover(orgId, program.id)
  const removeCover = useRemoveProgramCover(orgId, program.id)
  const all = usePrograms(orgId)
  const categorySuggestions = useMemo(
    () => Array.from(new Set((all.data ?? []).map((p) => p.category).filter((c): c is string => !!c))).sort((a, b) => a.localeCompare(b, 'sv')),
    [all.data],
  )

  const [values, setValues] = useState<ProgramFormValues>(() => valuesFromProgram(program))
  const [drafts, setDrafts] = useState<DayDraft[]>(() => program.days.map(draftFromDay))
  const [error, setError] = useState<ProgramFieldError | null>(null)
  const [dayErrors, setDayErrors] = useState<Record<string, string>>({})
  const [shareBusy, setShareBusy] = useState(false)
  const [shareError, setShareError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const modeLocked = drafts.length > 0 || program.days.length > 0
  const lengthWeeks = Math.min(PROGRAM_LIMITS.lengthWeeksMax, Math.max(PROGRAM_LIMITS.lengthWeeksMin, Math.round(Number(values.length_weeks)) || PROGRAM_LIMITS.lengthWeeksDefault))

  // Meta validity depends on the drafts too (length_weeks may never drop below the highest planned
  // week), so meta serializes from live refs. `suspendedRef` silences the exit flush after delete.
  const suspendedRef = useRef(false)
  const valuesRef = useRef(values)
  const draftsRef = useRef(drafts)
  const metaSave = useAutosave<ProgramInput>({
    serialize: () => {
      if (suspendedRef.current) return null
      if (validateProgramValues(valuesRef.current, t, maxPlannedWeek(draftsRef.current))) return null
      return toProgramInput(valuesRef.current)
    },
    save: async (input) => { await update.mutateAsync(input) },
    initial: toProgramInput(valuesFromProgram(program)),
  })
  // The draft keys behind each payload — serialize() stays side-effect free (see useWorkoutEditor).
  const payloadKeysRef = useRef(new WeakMap<ProgramDayInput[], string[]>())
  const daysSave = useAutosave<ProgramDayInput[]>({
    serialize: () => {
      if (suspendedRef.current) return null
      const ds = draftsRef.current
      for (const d of ds) if (validateDayDraft(d)) return null
      const days = ds.map(dayFromDraft)
      payloadKeysRef.current.set(days, ds.map((d) => d.key))
      return days
    },
    save: async (days) => {
      await metaSave.flush()
      const p = await replaceDays.mutateAsync(days)
      const keys = payloadKeysRef.current.get(days) ?? []
      const adopt = (d: DayDraft): DayDraft => {
        const i = keys.indexOf(d.key)
        const sd = i >= 0 ? p.days[i] : undefined
        return sd && !d.id ? { ...d, id: sd.id } : d
      }
      draftsRef.current = draftsRef.current.map(adopt)
      setDrafts((prev) => prev.map(adopt))
      if (draftsRef.current.every((d) => !validateDayDraft(d))) daysSave.reseed(draftsRef.current.map(dayFromDraft))
    },
    delayMs: 2000,
    initial: program.days.map(draftFromDay).map(dayFromDraft),
  })
  const status = combineStatus(metaSave.status, daysSave.status)

  function onValues(v: ProgramFormValues) {
    // A mode switch (only possible with zero days) resets the length to the default / nothing.
    if (v.schedule_mode !== valuesRef.current.schedule_mode) v = { ...v, length_weeks: v.schedule_mode === 'weekly' ? String(PROGRAM_LIMITS.lengthWeeksDefault) : '' }
    setValues(v)
    valuesRef.current = v
    setError(validateProgramValues(v, t, maxPlannedWeek(draftsRef.current)))
    metaSave.schedule()
  }
  function onDrafts(next: DayDraft[], opts?: { structural?: boolean }) {
    setDrafts(next)
    draftsRef.current = next
    const errs: Record<string, string> = {}
    for (const d of next) {
      const k = validateDayDraft(d)
      if (k) errs[d.key] = t(`programs:errors.${k}`)
    }
    setDayErrors(errs)
    if (opts?.structural) void daysSave.flush()
    else daysSave.schedule()
  }
  function onLengthWeeks(n: number) { onValues({ ...valuesRef.current, length_weeks: String(n) }) }
  function flushAll() {
    void metaSave.flush()
    void daysSave.flush()
  }

  async function onDelete(): Promise<boolean> {
    setActionError(null)
    try {
      await remove.mutateAsync(program.id)
      suspendedRef.current = true
      navigate(href('/train/build/programs'), { replace: true })
      return true
    } catch (err) {
      setActionError(err instanceof ApiError && err.code === 'program_in_use' ? t('programs:errors.programInUse') : apiErrorText(err))
      return false
    }
  }

  // Publishing is an explicit act with its own confirm and its own error surface — NEVER routed
  // through the autosave engine, whose silent chip would swallow the 400 empty_program answer.
  async function onShare(visibility: 'private' | 'public'): Promise<boolean> {
    setShareError(null)
    setShareBusy(true)
    try {
      await update.mutateAsync({ visibility })
      return true
    } catch (err) {
      setShareError(err instanceof ApiError && err.code === 'empty_program' ? t('programs:share.emptyError') : apiErrorText(err))
      return false
    } finally {
      setShareBusy(false)
    }
  }

  async function onDuplicate() {
    setActionError(null)
    try {
      // The copy is made from server state — flush local edits first so they are part of it.
      await Promise.all([metaSave.flush(), daysSave.flush()])
      const copy = await duplicate.mutateAsync(program.id)
      navigate(href(`/train/build/programs/${copy.id}`))
      window.scrollTo({ top: 0 })
    } catch (err) {
      setActionError(apiErrorText(err))
    }
  }

  return {
    program,
    values,
    drafts,
    error,
    dayErrors,
    status,
    lengthWeeks,
    modeLocked,
    categorySuggestions,
    onValues,
    onDrafts,
    onLengthWeeks,
    flushAll,
    onDelete,
    onDuplicate,
    onShare,
    shareBusy,
    shareError,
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
