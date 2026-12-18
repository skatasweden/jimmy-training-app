import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { useCreateProgram, useProgram, type Program } from '@/hooks/usePrograms'
import { useIsDesktop } from '@/lib/use-media-query'
import { SaveStatusChip } from '@/components/ui/SaveStatusChip'
import { SoftCard } from '@/components/soft/SoftCard'
import { PRIMARY, QUIET, QUIET_ICON } from '@/components/soft/soft'
import { BuildTop, MoreIcon, SectionHead } from '../ui'
import { ProgramMetaFields, toProgramInput, validateProgramValues, valuesFromProgram, type ProgramFieldError, type ProgramFormValues } from './ProgramForm'
import { ProgramAbout } from './ProgramAbout'
import { ProgramMenuSheet } from './ProgramMenuSheet'
import { ProgramShare } from './ProgramShare'
import { SequenceDaysBuilder } from './SequenceDaysBuilder'
import { useProgramEditor, type ProgramEditor } from './useProgramEditor'
import { WeeklyGridEditor } from './WeeklyGridEditor'
import { ProgramStudio } from '../studio/ProgramStudio'

/**
 * `/train/build/programs/new` (name + mode → POST → lands on the editor) and `/train/build/programs/:programId`
 * (the editor: meta fields + the ONE day editor for the program's mode). The editor autosaves
 * (spec 2026-08-28 D1): meta PATCHes on a 1 s debounce; days PUT on a 2 s debounce (every days PUT
 * rebuilds follower plan queues, so day text stays off the keystroke path) with structural changes
 * saving immediately, and the days engine flushes the meta first so "add a week, plan into it"
 * still works. Duplicate + soft delete in the header, inline confirm — never a modal. From lg the
 * same editor (`useProgramEditor`) opens as the program studio (spec 2026-12-18 §8).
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
  const program = useProgram(orgId, programId)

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
  return <EditLoaded key={program.data.id} program={program.data} />
}

export function EditLoaded({ program }: { program: Program }) {
  const editor = useProgramEditor(program)
  return useIsDesktop() ? <ProgramStudio editor={editor} /> : <PhoneEditor editor={editor} />
}

/** Below lg: the phone page (Skapa, 2026-12-17) — the days, "Om programmet", "Dela offentligt", the ⋯ menu. */
function PhoneEditor({ editor }: { editor: ProgramEditor }) {
  const { t } = useTranslation(['programs', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const [menu, setMenu] = useState(false)
  const { program, values, drafts, error, dayErrors, status, lengthWeeks, flushAll, onDrafts, actionError } = editor

  const daysEditor = values.schedule_mode === 'weekly' ? (
    <WeeklyGridEditor
      orgId={orgId}
      drafts={drafts}
      onChange={onDrafts}
      lengthWeeks={lengthWeeks}
      onLengthWeeks={editor.onLengthWeeks}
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
      {actionError ? <p role="alert" className="mb-4 text-[0.9rem] text-danger">{actionError}</p> : null}

      <form onSubmit={(e: FormEvent) => { e.preventDefault(); flushAll() }} onBlur={flushAll} className="space-y-8" noValidate>
        {daysEditor}
        <section className="space-y-3" aria-labelledby="pgAbout">
          <SectionHead id="pgAbout" title={t('build:about.program')} />
          <ProgramAbout editor={editor} />
        </section>
        {error && error.field === null ? <p role="alert" className="text-[0.9rem] text-danger">{error.text}</p> : null}
      </form>

      <section className="mt-8 space-y-3" aria-labelledby="pgShare">
        <SectionHead id="pgShare" title={t('programs:share.title')} />
        <ProgramShare editor={editor} />
      </section>

      {menu ? <ProgramMenuSheet editor={editor} label={values.name.trim() || program.name} onClose={() => setMenu(false)} /> : null}
    </div>
  )
}
