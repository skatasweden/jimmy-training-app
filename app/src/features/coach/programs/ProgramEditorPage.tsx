import { useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { dayFromDraft, draftFromDay, maxPlannedWeek, validateDayDraft, type DayDraft } from '@/lib/program-days'
import { apiErrorText } from '@/lib/api-errors'
import { PROGRAM_LIMITS, useCreateProgram, useDeleteProgram, useDuplicateProgram, useProgram, usePrograms, useRemoveProgramCover, useReplaceProgramDays, useUpdateProgram, useUploadProgramCover, type Program, type ProgramDayInput, type ProgramInput } from '@/hooks/usePrograms'
import { combineStatus, useAutosave } from '@/hooks/useAutosave'
import { BackLink } from '@/components/ui/BackLink'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { SaveStatusChip } from '@/components/ui/SaveStatusChip'
import { MediaSlot } from '@/components/media/MediaSlot'
import { ProgramMetaFields, toProgramInput, validateProgramValues, valuesFromProgram, type ProgramFieldError, type ProgramFormValues } from './ProgramForm'
import { SequenceDaysBuilder } from './SequenceDaysBuilder'
import { WeeklyGridEditor } from './WeeklyGridEditor'

/**
 * `/coach/programs/new` (name + mode → POST → lands on the editor) and `/coach/programs/:programId`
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
      navigate(href(`/coach/programs/${p.id}`), { replace: true })
      window.scrollTo({ top: 0 })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_name') setError({ field: 'name', text: t('programs:errors.invalidName') })
      else if (err instanceof ApiError && err.code === 'invalid_length_weeks') setError({ field: 'length_weeks', text: t('programs:errors.invalidLengthWeeks') })
      else setError({ field: null, text: apiErrorText(err) })
    }
  }

  return (
    <div className="max-w-[720px]">
      <PageHeader title={t('programs:editor.newTitle')} actions={<BackLink fallbackTo="/coach/programs" />} />
      <form onSubmit={submit} className="space-y-8" noValidate>
        <ProgramMetaFields values={values} onChange={setValues} error={error} compact />
        <div className="flex flex-wrap items-center justify-end gap-4 border-t border-line pt-6">
          {error && error.field === null ? <p role="alert" className="mr-auto text-[0.85rem] text-danger">{error.text}</p> : null}
          <Button type="submit" variant="primary" loading={create.isPending}>{t('programs:editor.submitCreate')}</Button>
        </div>
      </form>
    </div>
  )
}

function EditProgram({ programId }: { programId: string }) {
  const { t } = useTranslation(['programs', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const program = useProgram(orgId, programId)

  if (program.isLoading) return <p className="text-[0.85rem] text-muted">{t('common:loading')}</p>
  if (program.isError || !program.data) {
    return (
      <>
        <PageHeader title={t('programs:list.title')} actions={<BackLink fallbackTo="/coach/programs" />} />
        <EmptyState text={t('programs:errors.notFound')} action={<Link to={href('/coach/programs')} className={buttonClass({ variant: 'ghost' })}>{t('common:actions.back')}</Link>} />
      </>
    )
  }
  return <EditLoaded key={program.data.id} program={program.data} />
}

export function EditLoaded({ program }: { program: Program }) {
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
  const [confirming, setConfirming] = useState(false)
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
  const sentKeysRef = useRef<string[]>([])
  const daysSave = useAutosave<ProgramDayInput[]>({
    serialize: () => {
      if (suspendedRef.current) return null
      const ds = draftsRef.current
      for (const d of ds) if (validateDayDraft(d)) return null
      sentKeysRef.current = ds.map((d) => d.key)
      return ds.map(dayFromDraft)
    },
    save: async (days) => {
      await metaSave.flush()
      const p = await replaceDays.mutateAsync(days)
      const keys = sentKeysRef.current
      const adopt = (d: DayDraft): DayDraft => {
        const i = keys.indexOf(d.key)
        const sd = i >= 0 ? p.days[i] : undefined
        return sd && !d.id ? { ...d, key: sd.id, id: sd.id } : d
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
    if (v.schedule_mode !== values.schedule_mode) v = { ...v, length_weeks: v.schedule_mode === 'weekly' ? String(PROGRAM_LIMITS.lengthWeeksDefault) : '' }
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
      navigate(href('/coach/programs'), { replace: true })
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
      navigate(href(`/coach/programs/${copy.id}`))
      window.scrollTo({ top: 0 })
    } catch (err) {
      setActionError(apiErrorText(err))
    }
  }

  return (
    <div className="max-w-[1080px]">
      <PageHeader
        eyebrow={`${program.slug} · ${t(`programs:mode.${program.schedule_mode}`)}`}
        title={program.name}
        actions={
          <>
            <SaveStatusChip status={status} onRetry={flushAll} />
            <BackLink fallbackTo="/coach/programs" />
            {confirming ? (
              <>
                <Button variant="danger" onClick={() => void onDelete()} loading={remove.isPending}>{t('programs:editor.delete')}</Button>
                <Button variant="ghost" onClick={() => setConfirming(false)}>{t('common:actions.cancel')}</Button>
              </>
            ) : (
              <>
                <Button variant="ghost" onClick={() => void onDuplicate()} loading={duplicate.isPending}>{t('programs:editor.duplicate')}</Button>
                <Button variant="ghost" onClick={() => setConfirming(true)}>{t('programs:editor.delete')}</Button>
              </>
            )}
          </>
        }
      />
      {confirming ? <p className="mb-6 text-[0.9rem] text-muted">{t('programs:editor.deleteConfirm', { name: program.name })}</p> : null}
      {actionError ? <p role="alert" className="mb-6 text-[0.85rem] text-danger">{actionError}</p> : null}

      <form onSubmit={(e: FormEvent) => { e.preventDefault(); flushAll() }} onBlur={flushAll} className="space-y-10" noValidate>
        <div className="max-w-[720px]">
          <ProgramMetaFields values={values} onChange={onValues} error={error} modeLocked={modeLocked} categorySuggestions={categorySuggestions} />
        </div>
        <section className="max-w-[720px] space-y-5">
          <p className="eyebrow">{t('common:media.coverSection')}</p>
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
        </section>
        {values.schedule_mode === 'weekly' ? (
          <WeeklyGridEditor
            orgId={orgId}
            drafts={drafts}
            onChange={onDrafts}
            lengthWeeks={lengthWeeks}
            onLengthWeeks={onLengthWeeks}
            errors={dayErrors}
            workoutHref={(workoutId) => href(`/coach/workouts/${workoutId}`)}
            linkState={{ from: { label: program.name, to: `/coach/programs/${program.id}` } }}
          />
        ) : (
          <SequenceDaysBuilder
            orgId={orgId}
            drafts={drafts}
            onChange={onDrafts}
            errors={dayErrors}
            workoutHref={(workoutId) => href(`/coach/workouts/${workoutId}`)}
            linkState={{ from: { label: program.name, to: `/coach/programs/${program.id}` } }}
          />
        )}
        {error && error.field === null ? <p role="alert" className="text-[0.85rem] text-danger">{error.text}</p> : null}
      </form>

      <section className="mt-10 max-w-[720px] border-t border-line pt-6">
        <p className="eyebrow eyebrow--faint mb-3">{t('programs:share.title')}</p>
        {program.visibility === 'public' ? (
          <div className="flex flex-wrap items-center gap-4">
            <p className="text-[0.95rem] text-muted leading-[1.65]">{t('programs:share.publicState')}</p>
            <Button variant="ghost" onClick={() => void onShare('private')} loading={shareBusy}>{t('programs:share.unpublish')}</Button>
          </div>
        ) : shareConfirm ? (
          <div className="space-y-3">
            <p className="max-w-[52ch] text-[0.95rem] text-muted leading-[1.65]">{t('programs:share.confirmText')}</p>
            <div className="flex gap-3">
              <Button variant="primary" onClick={() => void onShare('public')} loading={shareBusy}>{t('programs:share.confirm')}</Button>
              <Button variant="ghost" onClick={() => setShareConfirm(false)}>{t('common:actions.cancel')}</Button>
            </div>
          </div>
        ) : (
          <Button variant="ghost" onClick={() => setShareConfirm(true)}>{t('programs:share.publish')}</Button>
        )}
        {shareError ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{shareError}</p> : null}
      </section>
    </div>
  )
}
