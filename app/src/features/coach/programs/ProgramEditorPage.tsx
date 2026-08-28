import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { dayFromDraft, draftFromDay, maxPlannedWeek, validateDayDraft, type DayDraft } from '@/lib/program-days'
import { apiErrorText } from '@/lib/api-errors'
import { PROGRAM_LIMITS, useCreateProgram, useDeleteProgram, useDuplicateProgram, useProgram, usePrograms, useRemoveProgramCover, useReplaceProgramDays, useUpdateProgram, useUploadProgramCover, type Program } from '@/hooks/usePrograms'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { MediaSlot } from '@/components/media/MediaSlot'
import { ProgramMetaFields, toProgramInput, validateProgramValues, valuesFromProgram, type ProgramFieldError, type ProgramFormValues } from './ProgramForm'
import { SequenceDaysBuilder } from './SequenceDaysBuilder'
import { WeeklyGridEditor } from './WeeklyGridEditor'

/**
 * `/coach/programs/new` (name + mode → POST → lands on the editor) and `/coach/programs/:programId`
 * (the editor: meta fields + the ONE day editor for the program's mode, ONE "Spara" that PATCHes
 * the meta first and then PUTs the day list — meta first so "add a week, plan into it" works in one
 * save; duplicate + soft delete in the header, inline confirm — never a modal).
 */
export function ProgramEditorPage() {
  const { programId } = useParams<{ programId: string }>()
  const isNew = !programId || programId === 'new'
  return isNew ? <CreateProgram /> : <EditProgram programId={programId} />
}

function BackLink() {
  const { t } = useTranslation('common')
  const href = useOrgHref()
  return <Link to={href('/coach/programs')} className="link-arrow">{t('actions.back')}</Link>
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
      <PageHeader title={t('programs:editor.newTitle')} actions={<BackLink />} />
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
        <PageHeader title={t('programs:list.title')} actions={<BackLink />} />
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
  const [saved, setSaved] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const pending = update.isPending || replaceDays.isPending
  const modeLocked = drafts.length > 0 || program.days.length > 0
  const lengthWeeks = Math.min(PROGRAM_LIMITS.lengthWeeksMax, Math.max(PROGRAM_LIMITS.lengthWeeksMin, Math.round(Number(values.length_weeks)) || PROGRAM_LIMITS.lengthWeeksDefault))

  function onValues(v: ProgramFormValues) {
    // A mode switch (only possible with zero days) resets the length to the default / nothing.
    if (v.schedule_mode !== values.schedule_mode) v = { ...v, length_weeks: v.schedule_mode === 'weekly' ? String(PROGRAM_LIMITS.lengthWeeksDefault) : '' }
    setValues(v)
    setDirty(true)
    setSaved(false)
  }
  function onDrafts(d: DayDraft[]) { setDrafts(d); setDirty(true); setSaved(false) }
  function onLengthWeeks(n: number) { onValues({ ...values, length_weeks: String(n) }) }

  async function save(e: FormEvent) {
    e.preventDefault()
    setSaved(false)
    setActionError(null)
    const metaErr = validateProgramValues(values, t, maxPlannedWeek(drafts))
    const errs: Record<string, string> = {}
    for (const d of drafts) {
      const k = validateDayDraft(d)
      if (k) errs[d.key] = t(`programs:errors.${k}`)
    }
    setError(metaErr)
    setDayErrors(errs)
    if (metaErr || Object.keys(errs).length > 0) return
    try {
      await update.mutateAsync(toProgramInput(values))
      const p = await replaceDays.mutateAsync(drafts.map(dayFromDraft))
      // adopt the server's canonical days (new days now carry ids) — same order, keys become ids
      setDrafts(p.days.map(draftFromDay))
      setValues(valuesFromProgram(p))
      setDirty(false)
      setSaved(true)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_name') setError({ field: 'name', text: t('programs:errors.invalidName') })
      else if (err instanceof ApiError && (err.code === 'invalid_length_weeks' || err.code === 'invalid_week')) setError({ field: 'length_weeks', text: t('programs:errors.invalidLengthWeeks') })
      else if (err instanceof ApiError && err.code === 'mode_locked') setError({ field: 'schedule_mode', text: t('programs:errors.modeLocked') })
      else if (err instanceof ApiError && err.code === 'invalid_workout') setActionError(t('programs:errors.invalidWorkout'))
      else setActionError(apiErrorText(err))
    }
  }

  async function onDelete() {
    setActionError(null)
    try {
      await remove.mutateAsync(program.id)
      navigate(href('/coach/programs'), { replace: true })
    } catch (err) {
      setActionError(err instanceof ApiError && err.code === 'program_in_use' ? t('programs:errors.programInUse') : apiErrorText(err))
      setConfirming(false)
    }
  }

  async function onDuplicate() {
    setActionError(null)
    try {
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
            <BackLink />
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

      <form onSubmit={save} className="space-y-10" noValidate>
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
          <WeeklyGridEditor orgId={orgId} drafts={drafts} onChange={onDrafts} lengthWeeks={lengthWeeks} onLengthWeeks={onLengthWeeks} errors={dayErrors} />
        ) : (
          <SequenceDaysBuilder orgId={orgId} drafts={drafts} onChange={onDrafts} errors={dayErrors} />
        )}
        <div className="flex flex-wrap items-center justify-end gap-4 border-t border-line pt-6">
          {error && error.field === null ? <p role="alert" className="mr-auto text-[0.85rem] text-danger">{error.text}</p> : null}
          {!error && saved ? <p className="mr-auto text-[0.85rem] text-muted">{t('programs:editor.saved')}</p> : null}
          {!error && !saved && dirty ? <p className="mr-auto font-mono text-[0.75rem] uppercase tracking-[0.12em] text-faint">{t('programs:days.unsaved')}</p> : null}
          <Button type="submit" variant="primary" loading={pending}>{t('programs:editor.submitSave')}</Button>
        </div>
      </form>
    </div>
  )
}
