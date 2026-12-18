import { useCallback, useEffect, useReducer, useRef, useState, type FormEvent } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PROGRAM_LIMITS } from '@/hooks/usePrograms'
import { useCreateWorkout, type WorkoutSummary } from '@/hooks/useWorkouts'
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
import { apiErrorText } from '@/lib/api-errors'
import { canAddDays, newRestDraft, newWorkoutDraft } from '@/lib/program-days'
import { DayPanel, type DayWorkoutHandle } from './DayPanel'
import { LibraryPane, LIBRARY_SEARCH_ID } from './LibraryPane'
import { addDay, copyInWeek, defaultTarget, initialDayKey, replaceWorkout, type DayTarget } from './program-target'
import { ProgramOutline, type ProgramView } from './ProgramOutline'
import { RightTabs, type RightTab } from './RightTabs'
import { StudioScope, useStudio } from './StudioContext'
import { RAIL_BUTTON, StudioFrame } from './StudioFrame'
import { WORKOUT_SEARCH_ID, WorkoutsPane } from './WorkoutsPane'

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

/**
 * The day workouts that were closed (another day, another view) and whose last save has not
 * ended well yet — the chip follows them until it has, and its retry re-runs them, so a day switch
 * never reports "Sparad" for a save that failed.
 */
function useLeftSaves() {
  const pending = useRef(new Map<() => Promise<AutosaveStatus>, AutosaveStatus>())
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const track = useCallback((flush: () => Promise<AutosaveStatus>) => {
    pending.current.set(flush, 'saving')
    bump()
    void flush().then((s) => {
      if (s === 'saved') pending.current.delete(flush)
      else pending.current.set(flush, s)
      bump()
    })
  }, [])
  const status = [...pending.current.values()].reduce<AutosaveStatus>(combineStatus, 'saved')
  const retry = () => { for (const flush of [...pending.current.keys()]) track(flush) }
  return { track, status, retry }
}

function Studio({ editor: base }: { editor: ProgramEditor }) {
  const { t } = useTranslation(['build', 'programs', 'common'])
  const { orgId } = useActiveOrg()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const { panes } = useStudio()
  const { program, values, drafts, error, status, actionError } = base
  const [view, setView] = useState<ProgramView>('days')
  const [menu, setMenu] = useState(false)
  const [selectedKey, setSelectedKey] = useState<string | null>(() => initialDayKey(drafts, params.get('day')))
  const [openWeeks, setOpenWeeks] = useState<Set<number>>(() => new Set([drafts.find((d) => d.key === selectedKey)?.week_number ?? 1]))
  const [target, setTarget] = useState<DayTarget | null>(null)
  const [tab, setTab] = useState<RightTab>(drafts.length ? 'exercises' : 'workouts')
  const [workoutStatus, setWorkoutStatus] = useState<AutosaveStatus>('saved')
  const [createError, setCreateError] = useState<string | null>(null)
  const create = useCreateWorkout(orgId)
  const workoutRef = useRef<DayWorkoutHandle | null>(null)
  const left = useLeftSaves()
  const nameError = error?.field === 'name'
  /** false = the open day's workout has an invalid row; it says so on the row (DayWorkoutHandle.leave). */
  const canLeave = useCallback(() => workoutRef.current?.leave() ?? true, [])

  // the selected day, or — when it went away — the first one again
  let day = selectedKey ? drafts.find((d) => d.key === selectedKey) ?? null : null
  if (!day && drafts.length > 0) {
    const k = initialDayKey(drafts, null)
    day = drafts.find((d) => d.key === k) ?? null
  }
  const dayKey = day?.key ?? null
  const dayId = day?.id ?? null
  const dayWeek = day?.week_number ?? null
  const dayRef = useRef(day)
  dayRef.current = day
  // Every day change from this studio goes through here: one that closes the open day's workout
  // (removes the day, or points it at another workout) waits until that workout's rows are valid.
  const editor: ProgramEditor = {
    ...base,
    onDrafts: (next, opts) => {
      const cur = dayRef.current
      const after = cur ? next.find((d) => d.key === cur.key) : undefined
      if (cur && (!after || after.workout?.id !== cur.workout?.id) && !canLeave()) return
      base.onDrafts(next, opts)
    },
  }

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
    if (key !== dayRef.current?.key && !canLeave()) return
    setSelectedKey(key)
    setTarget(null)
    setView('days')
  }, [canLeave])
  function onView(v: ProgramView) {
    if (v !== 'days' && !canLeave()) return
    setView(v)
  }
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
    setTab('workouts')
    setCreateError(null)
    panes.open('right')
    requestAnimationFrame(() => document.getElementById(WORKOUT_SEARCH_ID)?.focus({ preventScroll: true }))
    if (next.kind === 'cell') setOpenWeeks((s) => new Set(s).add(next.cell.week_number))
  }
  function flushEverything() {
    editor.flushAll()
    void workoutRef.current?.flush()
    left.retry()
  }
  const duplicateWeek = useDuplicateWeek({
    orgId,
    drafts,
    lengthWeeks: editor.lengthWeeks,
    // guarded where the sheet opens (onDuplicateWeek) — never half-way through its copies
    onChange: base.onDrafts,
    onLengthWeeks: editor.onLengthWeeks,
    onDone: (to, next) => {
      setOpenWeeks((s) => new Set(s).add(to))
      // Replace took the selected day away: open its copy in that week, not the program's first day
      const cur = dayRef.current
      if (cur && !next.some((d) => d.key === cur.key)) select(copyInWeek(drafts, next, cur.key, to))
    },
  })

  // ---- the Pass tab: where a day goes, and putting it there ----
  const mode = values.schedule_mode
  const effective: DayTarget = target ?? defaultTarget(mode, drafts, dayKey)
  const room = canAddDays(drafts, 1)
  const weekdayName = (wd: number) => t(`programs:weekday.${wd}`)
  const dayName = (key: string | null) => {
    const i = key ? drafts.findIndex((d) => d.key === key) : -1
    return i < 0 ? '' : mode === 'weekly'
      ? upperFirst(t('programs:week.cell', { week: drafts[i]!.week_number ?? 1, weekday: weekdayName(drafts[i]!.weekday ?? 1) }))
      : t('programs:days.dayN', { n: i + 1 })
  }
  const hint = effective.kind === 'replace'
    ? t('build:studio.program.target.replace', { name: dayName(effective.key) })
    : effective.kind === 'cell'
      ? t('build:studio.program.target.cell', { cell: t('programs:week.cell', { week: effective.cell.week_number, weekday: weekdayName(effective.cell.weekday) }) })
      : effective.key ? t('build:studio.program.target.after', { name: dayName(effective.key) }) : t('build:studio.program.target.end')
  const newName = effective.kind === 'replace'
    ? dayName(effective.key)
    : effective.kind === 'cell'
      ? `${t('programs:week.title', { n: effective.cell.week_number })} · ${weekdayName(effective.cell.weekday)}`
      : t('programs:days.dayN', { n: (effective.key ? drafts.findIndex((d) => d.key === effective.key) + 1 : drafts.length) + 1 })

  /** + on a workout: a day referencing it at the target (or the replaced day), selected, with Övningar open on it. */
  function pick(w: WorkoutSummary) {
    const cur = editor.drafts
    if (effective.kind === 'replace') {
      editor.onDrafts(replaceWorkout(cur, effective.key, { id: w.id, name: w.name, est_duration_min: w.est_duration_min, exercise_count: w.exercise_count, deleted: false }), { structural: true })
      select(effective.key)
    } else {
      if (!canAddDays(cur, 1)) return
      const d = newWorkoutDraft(w)
      editor.onDrafts(addDay(cur, effective, d), { structural: true })
      select(d.key)
    }
    setTab('exercises')
    // the Pass search that held the cursor is gone with its tab: put it where the next step is typed
    requestAnimationFrame(() => document.getElementById(LIBRARY_SEARCH_ID)?.focus({ preventScroll: true }))
  }
  function addRestDay() {
    if (effective.kind === 'replace' || !canAddDays(editor.drafts, 1)) return
    const d = newRestDraft(t('programs:days.rest'))
    editor.onDrafts(addDay(editor.drafts, effective, d), { structural: true })
    select(d.key)
  }
  /** Nytt pass: an empty workout (the existing create endpoint), then the same as + on it. */
  async function createAndPick(name: string) {
    if (effective.kind === 'replace' && !canLeave()) return
    setCreateError(null)
    try {
      const w = await create.mutateAsync({ name })
      pick({ ...w, exercise_count: w.rows.length })
    } catch (err) {
      setCreateError(apiErrorText(err))
    }
  }

  // `/` anywhere outside a field: open the library and put the cursor in its search
  const openRight = panes.open
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target
      if (el instanceof Element && el.closest('input,textarea,select,[contenteditable=""],[contenteditable="true"]')) return
      e.preventDefault()
      setTab('exercises')
      openRight('right')
      requestAnimationFrame(() => document.getElementById(LIBRARY_SEARCH_ID)?.focus())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openRight])

  const place = day ? dayName(day.key) : ''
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
      <span className="shrink-0"><SaveStatusChip status={combineStatus(combineStatus(status, workoutStatus), left.status)} onRetry={flushEverything} /></span>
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
        onLeft={left.track}
        workoutRef={workoutRef}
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
            onView={onView}
            selectedKey={dayKey}
            onSelect={select}
            target={target}
            onTarget={onTarget}
            openWeeks={openWeeks}
            onToggleWeek={toggleWeek}
            onDuplicateWeek={(week) => { if (canLeave()) duplicateWeek.open(week) }}
          />
        }
        middle={
          <>
            {actionError ? <p role="alert" className="mb-4 text-[0.9rem] text-danger">{actionError}</p> : null}
            {middle}
            {error && error.field === null ? <p role="alert" className="mt-4 text-[0.9rem] text-danger">{error.text}</p> : null}
          </>
        }
        right={
          <RightTabs
            tab={tab}
            onTab={setTab}
            exercisesBlocked={restReason}
            exercises={<LibraryPane disabledReason={restReason} />}
            workouts={
              <WorkoutsPane
                hint={hint}
                explicit={target !== null}
                onClearTarget={() => setTarget(null)}
                replacing={effective.kind === 'replace'}
                blocked={effective.kind === 'replace' || room ? null : t('build:programs.tooMany', { max: PROGRAM_LIMITS.daysMax })}
                onPick={pick}
                onRest={addRestDay}
                onCreate={(name) => void createAndPick(name)}
                creating={create.isPending}
                error={createError}
                defaultName={newName}
              />
            }
          />
        }
      />
      {duplicateWeek.sheet}
      {menu ? <ProgramMenuSheet editor={editor} label={values.name.trim() || program.name} onClose={() => setMenu(false)} /> : null}
    </>
  )
}
