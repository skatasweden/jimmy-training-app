import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PROGRAM_LIMITS } from '@/hooks/usePrograms'
import { combineStatus, type AutosaveStatus } from '@/hooks/useAutosave'
import { BackLink } from '@/components/ui/BackLink'
import { SaveStatusChip } from '@/components/ui/SaveStatusChip'
import { SoftCard } from '@/components/soft/SoftCard'
import { MoreIcon } from '../ui'
import { ProgramAbout } from '../programs/ProgramAbout'
import { ProgramMenuSheet } from '../programs/ProgramMenuSheet'
import { ProgramShare } from '../programs/ProgramShare'
import { useDuplicateWeek } from '../programs/DuplicateWeekSheet'
import type { ProgramEditor } from '../programs/useProgramEditor'
import { useActiveOrg } from '@/lib/org-context'
import { DayPanel } from './DayPanel'
import { LibraryPane, LIBRARY_SEARCH_ID } from './LibraryPane'
import { initialDayKey, type DayTarget } from './program-target'
import { ProgramOutline, type ProgramView } from './ProgramOutline'
import { StudioScope, useStudio } from './StudioContext'
import { RAIL_BUTTON, StudioFrame } from './StudioFrame'

/**
 * The program editor from lg (spec 2026-12-18 §8): the plan on the left (days, or weeks →
 * weekdays → days), the selected day's workout in the middle — edited in place with the workout
 * studio's own rows — and the library on the right. One `useProgramEditor` with the phone page
 * (one write path for the days and the meta); each day's workout runs its own `useWorkoutEditor`.
 * The selected day is in the URL (`?day=<id>`) once it has an id, so a reload keeps it.
 */
export function ProgramStudio({ editor }: { editor: ProgramEditor }) {
  return (
    <StudioScope>
      <Studio editor={editor} />
    </StudioScope>
  )
}

const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function Studio({ editor }: { editor: ProgramEditor }) {
  const { t } = useTranslation(['build', 'programs', 'common'])
  const { orgId } = useActiveOrg()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const { panes } = useStudio()
  const { program, values, drafts, error, status, actionError } = editor
  const [view, setView] = useState<ProgramView>('days')
  const [menu, setMenu] = useState(false)
  const [selectedKey, setSelectedKey] = useState<string | null>(() => initialDayKey(drafts, params.get('day')))
  const [openWeeks, setOpenWeeks] = useState<Set<number>>(() => new Set([drafts.find((d) => d.key === selectedKey)?.week_number ?? 1]))
  const [target, setTarget] = useState<DayTarget | null>(null)
  const [workoutStatus, setWorkoutStatus] = useState<AutosaveStatus>('saved')
  const workoutFlush = useRef<(() => void) | null>(null)
  const nameError = error?.field === 'name'

  // the selected day, or — when it went away — the first one again
  let day = selectedKey ? drafts.find((d) => d.key === selectedKey) ?? null : null
  if (!day && drafts.length > 0) {
    const k = initialDayKey(drafts, null)
    day = drafts.find((d) => d.key === k) ?? null
  }
  const dayKey = day?.key ?? null
  const dayId = day?.id ?? null
  const dayWeek = day?.week_number ?? null

  // ?day=<id>: a reload opens the same day (a new day gets it once its save adopted the id)
  useEffect(() => {
    if (!dayId || params.get('day') === dayId) return
    setParams((p) => { const n = new URLSearchParams(p); n.set('day', dayId); return n }, { replace: true, state: location.state })
  }, [dayId, params, setParams, location.state])
  // the selected day's week is open
  useEffect(() => {
    if (dayWeek !== null) setOpenWeeks((s) => (s.has(dayWeek) ? s : new Set(s).add(dayWeek)))
  }, [dayWeek])

  const select = useCallback((key: string | null) => {
    setSelectedKey(key)
    setTarget(null)
    setView('days')
  }, [])
  function toggleWeek(week: number) {
    setOpenWeeks((s) => {
      const n = new Set(s)
      if (n.has(week)) n.delete(week)
      else n.add(week)
      return n
    })
  }
  function onTarget(next: DayTarget) {
    setTarget(next)
    setView('days')
    panes.open('right')
    if (next.kind === 'cell') setOpenWeeks((s) => new Set(s).add(next.cell.week_number))
  }
  function flushEverything() {
    editor.flushAll()
    workoutFlush.current?.()
  }
  const duplicateWeek = useDuplicateWeek({
    orgId,
    drafts,
    lengthWeeks: editor.lengthWeeks,
    onChange: editor.onDrafts,
    onLengthWeeks: editor.onLengthWeeks,
    onDone: (to) => setOpenWeeks((s) => new Set(s).add(to)),
  })

  // `/` anywhere outside a field: open the library and put the cursor in its search
  const openRight = panes.open
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target
      if (el instanceof Element && el.closest('input,textarea,select,[contenteditable=""],[contenteditable="true"]')) return
      e.preventDefault()
      openRight('right')
      requestAnimationFrame(() => document.getElementById(LIBRARY_SEARCH_ID)?.focus())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openRight])

  const place = day
    ? values.schedule_mode === 'weekly'
      ? upperFirst(t('programs:week.cell', { week: day.week_number ?? 1, weekday: t(`programs:weekday.${day.weekday ?? 1}`) }))
      : t('programs:days.dayN', { n: drafts.indexOf(day) + 1 })
    : ''
  const restReason = !day
    ? t('build:studio.program.noDayExercises')
    : !day.workout ? t('build:studio.program.restNoExercises') : day.workout.deleted ? t('build:studio.program.deleted') : null

  const top = (
    <>
      <span className="shrink-0 text-[0.9rem]"><BackLink fallbackTo="/train/build/programs" /></span>
      <span className="h-6 w-px shrink-0 bg-line-soft" aria-hidden="true" />
      <label htmlFor="studio-name" className="sr-only">{t('programs:fields.name')}</label>
      <input
        id="studio-name"
        value={values.name}
        maxLength={PROGRAM_LIMITS.nameMax}
        onChange={(e) => editor.onValues({ ...values, name: e.target.value })}
        onBlur={editor.flushAll}
        aria-invalid={nameError || undefined}
        aria-describedby={nameError ? 'studio-name-error' : undefined}
        className={`min-w-0 flex-1 truncate rounded-control bg-transparent px-2 py-1 font-display text-[1.25rem] leading-[1.2] text-ink outline-none hover:bg-paper-2 focus-visible:bg-surface focus-visible:ring-2 focus-visible:ring-ink/20 ${nameError ? 'ring-2 ring-danger' : ''}`}
      />
      {nameError ? <span id="studio-name-error" role="alert" className="shrink-0 text-[0.85rem] text-danger">{error.text}</span> : null}
      <span className="shrink-0"><SaveStatusChip status={combineStatus(status, workoutStatus)} onRetry={flushEverything} /></span>
      <button type="button" onClick={() => setMenu(true)} aria-haspopup="dialog" aria-label={t('build:menu.program')} title={t('build:menu.program')} className={RAIL_BUTTON} data-testid="editor-menu"><MoreIcon /></button>
    </>
  )

  let middle
  if (view === 'about') {
    middle = (
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); editor.flushAll() }} onBlur={editor.flushAll} noValidate>
        <ProgramAbout editor={editor} />
      </form>
    )
  } else if (view === 'share') {
    middle = <ProgramShare editor={editor} />
  } else if (day) {
    middle = (
      <DayPanel
        key={day.key}
        editor={editor}
        day={day}
        place={place}
        onSelect={select}
        onReplace={() => onTarget({ kind: 'replace', key: day.key })}
        onStatus={setWorkoutStatus}
        flushRef={workoutFlush}
      />
    )
  } else {
    middle = (
      <SoftCard className="mx-auto mt-10 max-w-[520px] text-center" data-testid="program-empty">
        <p className="text-[1rem] leading-[1.6] text-muted">{t('build:studio.program.emptyProgram')}</p>
      </SoftCard>
    )
  }

  return (
    <>
      <StudioFrame
        top={top}
        forceRightOpen={drafts.length === 0}
        left={
          <ProgramOutline
            editor={editor}
            view={view}
            onView={setView}
            selectedKey={dayKey}
            onSelect={select}
            target={target}
            onTarget={onTarget}
            openWeeks={openWeeks}
            onToggleWeek={toggleWeek}
            onDuplicateWeek={duplicateWeek.open}
          />
        }
        middle={
          <>
            {actionError ? <p role="alert" className="mb-4 text-[0.9rem] text-danger">{actionError}</p> : null}
            {middle}
            {error && error.field === null ? <p role="alert" className="mt-4 text-[0.9rem] text-danger">{error.text}</p> : null}
          </>
        }
        right={<LibraryPane disabledReason={restReason} />}
      />
      {duplicateWeek.sheet}
      {menu ? <ProgramMenuSheet editor={editor} label={values.name.trim() || program.name} onClose={() => setMenu(false)} /> : null}
    </>
  )
}
