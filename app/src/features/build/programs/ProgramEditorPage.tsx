import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { dayFromDraft, draftFromDay, maxPlannedWeek, validateDayDraft, type DayDraft } from '@/lib/program-days'
import { apiErrorText } from '@/lib/api-errors'
import { PROGRAM_LIMITS, useCreateProgram, useDeleteProgram, useDuplicateProgram, useProgram, usePrograms, useRemoveProgramCover, useReplaceProgramDays, useUpdateProgram, useUploadProgramCover, type Program, type ProgramDayInput, type ProgramInput } from '@/hooks/usePrograms'
import { combineStatus, useAutosave } from '@/hooks/useAutosave'
import { SaveStatusChip } from '@/components/ui/SaveStatusChip'
import { Sheet } from '@/components/ui/Sheet'
import { SoftCard } from '@/components/soft/SoftCard'
import { DANGER_SMALL, PRIMARY, QUIET, QUIET_ICON, QUIET_SMALL } from '@/components/soft/soft'
import { BuildTop, MoreIcon, SectionHead } from '../ui'
import { MediaSlot } from '@/components/media/MediaSlot'
import { ProgramMetaFields, toProgramInput, validateProgramValues, valuesFromProgram, type ProgramFieldError, type ProgramFormValues } from './ProgramForm'
import { SequenceDaysBuilder } from './SequenceDaysBuilder'
import { WeeklyGridEditor } from './WeeklyGridEditor'

/**
 * `/train/build/programs/new` (name + mode → POST → lands on the editor) and `/train/build/programs/:programId`
 * (the editor: meta fields + the ONE day editor for the program's mode). The editor autosaves
 * (spec 2026-08-28 D1): meta PATCHes on a 1 s debounce; days PUT on a 2 s debounce (every days PUT
 * rebuilds follower plan queues, so day text stays off the keystroke path) with structural changes
 * saving immediately, and the days engine flushes the meta first so "add a week, plan into it"
 * still works. Duplicate + soft delete in the header, inline confirm — never a modal.
 */
export function ProgramEditorPage() {
  const { programId } = useParams<{ programId: string }>()
  const isNew = !programId || programId === 'new'
  return isNew ? <CreateProgram /> : <EditProgram programId={programId} />
}

function CreateProgram() {
  const { t } = useTranslation(['programs', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const navigate = useNavigate()
  const create = useCreateProgram(orgId)
  const [values, setValues] = useState<ProgramFormValues>(valuesFromProgram(null))
  const [error, setError] = useState<ProgramFieldError | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const v = validateProgramValues(values, t)
    setError(v)
    if (v) return
    try {
      const p = await create.mutateAsync(toProgramInput(values))
      navigate(href(`/train/build/programs/${p.id}`), { replace: true })
      window.scrollTo({ top: 0 })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_name') setError({ field: 'name', text: t('programs:errors.invalidName') })
      else if (err instanceof ApiError && err.code === 'invalid_length_weeks') setError({ field: 'length_weeks', text: t('programs:errors.invalidLengthWeeks') })
      else setError({ field: null, text: apiErrorText(err) })
    }
  }

  return (
    <div className="mx-auto max-w-[640px]">
      <BuildTop back="/train/build/programs" title={t('programs:editor.newTitle')} />
      <form onSubmit={submit} className="space-y-4" noValidate>
        <SoftCard>
          <ProgramMetaFields values={values} onChange={setValues} error={error} compact />
        </SoftCard>
        {error && error.field === null ? <p role="alert" className="text-[0.9rem] text-danger">{error.text}</p> : null}
        <button type="submit" className={PRIMARY} disabled={create.isPending}>{t('programs:editor.submitCreate')}</button>
      </form>
    </div>
  )
}

function EditProgram({ programId }: { programId: string }) {
  const { t } = useTranslation(['programs', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const program = useProgram(orgId, programId, { fresh: true })

  if (program.isLoading) return <p className="text-[0.85rem] text-muted">{t('common:loading')}</p>
  if (!program.data) {
    return (
      <>
        <BuildTop back="/train/build/programs" title={t('programs:list.title')} />
        <SoftCard>
          <p className="text-[0.95rem] leading-[1.6] text-muted">{t('programs:errors.notFound')}</p>
          <Link to={href('/train/build/programs')} className={`${QUIET} mt-4`}>{t('common:actions.back')}</Link>
        </SoftCard>
      </>
    )
  }
  return <EditLoaded key={program.data.id} program={program.data} reload={async () => (await program.refetch({ throwOnError: true })).data!} />
}

/** What the server has, to tell a change made somewhere else (an AI, another device) from the answer to our own save. */
const metaOf = (p: Program) => JSON.stringify(toProgramInput(valuesFromProgram(p)))
const daysOf = (p: Program) => JSON.stringify(p.days.map(draftFromDay))

function EditLoaded({ program, reload }: { program: Program; reload: () => Promise<Program> }) {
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
  const error = validateProgramValues(values, t, maxPlannedWeek(drafts))
  const dayErrors: Record<string, string> = {}
  for (const d of drafts) {
    const k = validateDayDraft(d)
    if (k) dayErrors[d.key] = t(`programs:errors.${k}`)
  }
  const [confirming, setConfirming] = useState(false)
  const [menu, setMenu] = useState(false)
  const [shareConfirm, setShareConfirm] = useState(false)
  const [shareBusy, setShareBusy] = useState(false)
  const [shareError, setShareError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const modeLocked = drafts.length > 0 || program.days.length > 0
  const lengthWeeks = Math.min(PROGRAM_LIMITS.lengthWeeksMax, Math.max(PROGRAM_LIMITS.lengthWeeksMin, Math.round(Number(values.length_weeks)) || PROGRAM_LIMITS.lengthWeeksDefault))

  // Two autosave engines — meta (PATCH, 1 s) and days (PUT full list, 2 s — every days PUT
  // rebuilds follower plan queues; structural changes flush immediately). Meta validity depends on
  // the drafts too (length_weeks may never drop below the highest planned week), so meta
  // serializes from live refs. The days engine flushes the meta FIRST so "add a week, plan into
  // it" keeps its meta-before-days ordering. `suspendedRef` silences the exit flush after delete.
  const suspendedRef = useRef(false)
  const seenMeta = useRef(metaOf(program))
  const seenDays = useRef(daysOf(program))
  const valuesRef = useRef(values)
  const draftsRef = useRef(drafts)
  const metaSave = useAutosave<ProgramInput>({
    serialize: () => {
      if (suspendedRef.current) return null
      if (validateProgramValues(valuesRef.current, t, maxPlannedWeek(draftsRef.current))) return null
      return toProgramInput(valuesRef.current)
    },
    save: async (input) => { seenMeta.current = metaOf(await update.mutateAsync(input)) },
    initial: toProgramInput(valuesFromProgram(program)),
  })
  const daysSave = useAutosave<ProgramDayInput[]>({
    serialize: () => {
      if (suspendedRef.current) return null
      const ds = draftsRef.current
      for (const d of ds) if (validateDayDraft(d)) return null
      return ds.map(dayFromDraft)
    },
    save: async (days) => {
      // What `days` was made of: edits made from here on are not in the answer. New days get their
      // ids from the answer; a draft's `key` never changes, so an open sheet stays open.
      const sent = draftsRef.current
      await metaSave.flush()
      try {
        const p = await replaceDays.mutateAsync(days)
        seenDays.current = daysOf(p)
        // the answer comes by week and weekday, in our order inside a day (the sort is stable)
        const answered = [...sent].sort((a, b) => (a.week_number ?? 0) - (b.week_number ?? 0) || (a.weekday ?? 0) - (b.weekday ?? 0))
        const ids = new Map(answered.map((d, i) => [d.key, p.days[i]?.id]))
        const adopt = (d: DayDraft): DayDraft => (d.id || !ids.get(d.key) ? d : { ...d, id: ids.get(d.key) })
        daysSave.reseed(sent.map(adopt).map(dayFromDraft))
        draftsRef.current = draftsRef.current.map(adopt)
        setDrafts((prev) => prev.map(adopt))
      } catch (err) {
        // The days were replaced somewhere else: ours can never be saved again, so show the new ones and say so.
        if (!(err instanceof ApiError && err.code === 'invalid_day_id')) throw err
        takeDays(await reload())
        setActionError(t('programs:editor.changedElsewhere'))
      }
    },
    delayMs: 2000,
    initial: program.days.map(draftFromDay).map(dayFromDraft),
  })
  const status = combineStatus(metaSave.status, daysSave.status)
  // What stops the save, said at the top too: the day or the field may be far down the page.
  const refused = daysSave.status === 'error' && replaceDays.error instanceof ApiError && replaceDays.error.code === 'invalid_workout'
  const stopped = Object.values(dayErrors)[0] ?? error?.text ?? (refused ? t('programs:errors.invalidWorkout') : undefined)

  function takeDays(p: Program) {
    seenDays.current = daysOf(p)
    const keys = new Map(draftsRef.current.map((d) => [d.id, d.key]))
    draftsRef.current = p.days.map((d) => ({ ...draftFromDay(d), key: keys.get(d.id) ?? d.id }))
    setDrafts(draftsRef.current)
    daysSave.reseed(draftsRef.current.map(dayFromDraft))
  }
  // Changed somewhere else and read again (the page opened, the app shown): take it, unless there
  // is something unsaved here.
  useEffect(() => {
    if (metaOf(program) !== seenMeta.current && metaSave.isClean()) {
      seenMeta.current = metaOf(program)
      valuesRef.current = valuesFromProgram(program)
      setValues(valuesRef.current)
      metaSave.reseed(toProgramInput(valuesRef.current))
    }
    if (daysOf(program) !== seenDays.current && daysSave.isClean()) takeDays(program)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new answer from the server counts
  }, [program])

  function onValues(v: ProgramFormValues) {
    // A mode switch (only possible with zero days) resets the length to the default / nothing.
    if (v.schedule_mode !== values.schedule_mode) v = { ...v, length_weeks: v.schedule_mode === 'weekly' ? String(PROGRAM_LIMITS.lengthWeeksDefault) : '' }
    setValues(v)
    valuesRef.current = v
    metaSave.schedule()
  }
  function onDrafts(next: DayDraft[], opts?: { structural?: boolean }) {
    setActionError(null)
    setDrafts(next)
    draftsRef.current = next
    if (opts?.structural) void daysSave.flush()
    else daysSave.schedule()
  }
  function onLengthWeeks(n: number) { onValues({ ...values, length_weeks: String(n) }) }
  function flushAll() {
    void metaSave.flush()
    void daysSave.flush()
  }

  async function onDelete() {
    setActionError(null)
    try {
      await remove.mutateAsync(program.id)
      suspendedRef.current = true
      navigate(href('/train/build/programs'), { replace: true })
    } catch (err) {
      setActionError(err instanceof ApiError && err.code === 'program_in_use' ? t('programs:errors.programInUse') : apiErrorText(err))
      setConfirming(false)
    }
  }

  // Publishing is an explicit act with its own confirm and its own error surface — NEVER routed
  // through the autosave engine, whose silent chip would swallow the 400 empty_program answer.
  async function onShare(visibility: 'private' | 'public') {
    setShareError(null)
    setShareBusy(true)
    try {
      await update.mutateAsync({ visibility })
      setShareConfirm(false)
    } catch (err) {
      setShareError(err instanceof ApiError && err.code === 'empty_program' ? t('programs:share.emptyError') : apiErrorText(err))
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

  const daysEditor = values.schedule_mode === 'weekly' ? (
    <WeeklyGridEditor
      orgId={orgId}
      drafts={drafts}
      onChange={onDrafts}
      lengthWeeks={lengthWeeks}
      onLengthWeeks={onLengthWeeks}
      errors={dayErrors}
      workoutHref={(workoutId) => href(`/train/build/workouts/${workoutId}`)}
      linkState={{ from: { label: program.name, to: `/train/build/programs/${program.id}` } }}
    />
  ) : (
    <SequenceDaysBuilder
      orgId={orgId}
      drafts={drafts}
      onChange={onDrafts}
      errors={dayErrors}
      workoutHref={(workoutId) => href(`/train/build/workouts/${workoutId}`)}
      linkState={{ from: { label: program.name, to: `/train/build/programs/${program.id}` } }}
    />
  )

  return (
    <div className={`mx-auto ${values.schedule_mode === 'weekly' ? 'max-w-[960px]' : 'max-w-[640px]'}`}>
      <BuildTop
        back="/train/build/programs"
        title={values.name.trim() || program.name}
        status={<SaveStatusChip status={status} onRetry={flushAll} />}
        action={<button type="button" onClick={() => setMenu(true)} aria-haspopup="dialog" aria-label={t('build:menu.program')} className={QUIET_ICON} data-testid="editor-menu"><MoreIcon /></button>}
      />
      {actionError ?? stopped ? <p role="alert" className="mb-4 text-[0.9rem] text-danger">{actionError ?? stopped}</p> : null}

      <form onSubmit={(e: FormEvent) => { e.preventDefault(); flushAll() }} onBlur={flushAll} className="space-y-8" noValidate>
        {daysEditor}
        <section className="space-y-3" aria-labelledby="pgAbout">
          <SectionHead id="pgAbout" title={t('build:about.program')} />
          <SoftCard className="space-y-8">
            <ProgramMetaFields values={values} onChange={onValues} error={error} modeLocked={modeLocked} categorySuggestions={categorySuggestions} />
            <div className="space-y-3">
              <p className="text-[0.95rem] font-medium text-ink">{t('common:media.coverSection')}</p>
              <MediaSlot
                kind="image"
                current={program.cover}
                url={program.cover_url}
                busy={uploadCover.isPending || removeCover.isPending}
                label={t('common:media.cover')}
                hint={t('common:media.coverHint')}
                inputId="programCover"
                onUpload={async (file) => { await uploadCover.mutateAsync(file) }}
                onRemove={async () => { await removeCover.mutateAsync() }}
              />
            </div>
          </SoftCard>
        </section>
      </form>

      <section className="mt-8 space-y-3" aria-labelledby="pgShare">
        <SectionHead id="pgShare" title={t('programs:share.title')} />
        <SoftCard className="space-y-4">
          {program.visibility === 'public' ? (
            <>
              <p className="text-[0.95rem] leading-[1.6] text-muted">{t('programs:share.publicState')}</p>
              <button type="button" className={`${QUIET} w-full`} onClick={() => void onShare('private')} disabled={shareBusy}>{t('programs:share.unpublish')}</button>
            </>
          ) : shareConfirm ? (
            <>
              <p className="text-[0.95rem] leading-[1.6] text-muted">{t('programs:share.confirmText')}</p>
              <button type="button" className={PRIMARY} onClick={() => void onShare('public')} disabled={shareBusy}>{t('programs:share.confirm')}</button>
              <button type="button" className={`${QUIET} w-full`} onClick={() => setShareConfirm(false)}>{t('common:actions.cancel')}</button>
            </>
          ) : (
            <button type="button" className={`${QUIET} w-full`} onClick={() => setShareConfirm(true)}>{t('programs:share.publish')}</button>
          )}
          {shareError ? <p role="alert" className="text-[0.9rem] text-danger">{shareError}</p> : null}
        </SoftCard>
      </section>

      {menu ? (
        <Sheet label={values.name.trim() || program.name} closeLabel={t('common:actions.close')} onClose={() => { setMenu(false); setConfirming(false) }}>
          <div className="mt-4 space-y-2" data-testid="editor-menu-sheet">
            {confirming ? (
              <div className="space-y-4 rounded-control bg-surface p-4">
                <p className="text-[0.95rem] leading-[1.6] text-ink">{t('programs:editor.deleteConfirm', { name: program.name })}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={DANGER_SMALL} onClick={() => void onDelete()} disabled={remove.isPending}>{t('programs:editor.delete')}</button>
                  <button type="button" className={QUIET_SMALL} onClick={() => setConfirming(false)}>{t('common:actions.cancel')}</button>
                </div>
              </div>
            ) : (
              <>
                <button type="button" className={`${QUIET} w-full`} onClick={() => { setMenu(false); void onDuplicate() }} disabled={duplicate.isPending}>{t('programs:editor.duplicate')}</button>
                <button type="button" className={`${QUIET} w-full text-danger`} onClick={() => setConfirming(true)}>{t('programs:editor.delete')}</button>
              </>
            )}
          </div>
        </Sheet>
      ) : null}
    </div>
  )
}
