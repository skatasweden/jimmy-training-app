import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useIsMutating } from '@tanstack/react-query'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { PROGRAM_LIMITS } from '@/hooks/usePrograms'
import { useDuplicateWorkout, useWorkout, workoutRowsMutationKey, type Workout } from '@/hooks/useWorkouts'
import { validateDraft } from '@/lib/prescription'
import { useContentName } from '@/hooks/useContentName'
import type { AutosaveStatus } from '@/hooks/useAutosave'
import { canAddDays, duplicateDay, type DayDraft } from '@/lib/program-days'
import type { FromState } from '@/components/ui/BackLink'
import { SoftCard } from '@/components/soft/SoftCard'
import { FACT } from '@/components/soft/soft'
import { DayFields } from '../programs/DayFields'
import { DayMoveFields } from '../programs/DayMoveFields'
import { CopyIcon } from '../programs/DuplicateWeekSheet'
import type { ProgramEditor } from '../programs/useProgramEditor'
import { useWorkoutEditor } from '../workouts/useWorkoutEditor'
import { H2 } from '../ui'
import { totalsView, warningsByKey } from './coach-view'
import { replaceWorkout, sharedCount, type Cell } from './program-target'
import { RowsPane, selectOnly, useRowSelection } from './RowsPane'
import { WARNING_FIELD } from './WorkoutOutline'

/** What the studio holds of the open day's workout editor. */
export interface DayWorkoutHandle {
  /** Save everything now; resolves to how it ended. */
  flush: () => Promise<AutosaveStatus>
  /**
   * May the day be left (another day, another workout, another view)? false = a row is invalid
   * and would not be saved: that row is selected and the reason shown — never dropped silently.
   */
  leave: () => boolean
}

/** A 40px quiet pill — the studio's pointer-first size (spec 2026-12-18 §4.4). */
const TOOL = 'inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-full bg-paper-2 px-4 text-[0.88rem] font-medium text-ink transition-colors duration-150 hover:bg-paper-3 disabled:cursor-not-allowed disabled:opacity-40'
const LINK = 'inline-flex min-h-[40px] items-center text-[0.9rem] font-medium text-accent underline underline-offset-4 hover:text-ink'

/**
 * The middle of the program studio (spec 2026-12-18 §8.2): the selected day's card — where it
 * sits, its workout, Duplicera dagen / Ta bort dagen, its fields behind one disclosure (label,
 * note, valfritt, and for weekly the week and weekday) — and under it the day's workout as the
 * workout studio's own rows (`DayWorkout`), so the library adds straight into it. Day fields write
 * through the program's days engine (debounced); the rows through the workout's own engine.
 */
export function DayPanel({ editor, day, place, onSelect, onReplace, onStatus, onLeft, workoutRef }: {
  editor: ProgramEditor
  day: DayDraft
  /** "Dag 3" or "Vecka 3, onsdag". */
  place: string
  onSelect: (key: string | null) => void
  /** Byt pass: the Pass tab replaces this day's workout. */
  onReplace: () => void
  onStatus: (s: AutosaveStatus) => void
  /** The day's workout editor closed: its last save — the studio's chip follows it (and retries it). */
  onLeft: (flush: () => Promise<AutosaveStatus>) => void
  workoutRef: MutableRefObject<DayWorkoutHandle | null>
}) {
  const { t } = useTranslation(['build', 'programs', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const names = useContentName()
  const duplicateWorkout = useDuplicateWorkout(orgId)
  const { drafts, onDrafts, program, lengthWeeks } = editor
  const weekly = editor.values.schedule_mode === 'weekly'
  const [details, setDetails] = useState(!day.workout)
  const [copyError, setCopyError] = useState<string | null>(null)
  const room = canAddDays(drafts, 1)
  const workout = day.workout
  const live = workout && !workout.deleted ? workout : null
  const shared = live ? sharedCount(drafts, live.id) : 0
  const workoutName = workout ? names.workout(workout) : null
  const title = day.label.trim() || workoutName || t('build:studio.program.restDay')
  const linkState: { from: FromState } = { from: { label: program.name, to: `/train/build/programs/${program.id}${day.id ? `?day=${day.id}` : ''}` } }

  function patch(d: DayDraft) {
    onDrafts(drafts.map((x) => (x.key === day.key ? d : x)))
  }
  function duplicate() {
    const i = drafts.findIndex((d) => d.key === day.key)
    if (i < 0 || !room) return
    const next = duplicateDay(drafts, day.key)
    onDrafts(next, { structural: true })
    onSelect(next[i + 1]!.key)
  }
  function remove() {
    const i = drafts.findIndex((d) => d.key === day.key)
    const next = drafts.filter((d) => d.key !== day.key)
    onDrafts(next, { structural: true })
    onSelect(next[Math.min(i, next.length - 1)]?.key ?? null)
  }
  /** Move to another cell: the day leaves its old cell and becomes the LAST slot of the new one. */
  function moveToCell(c: Cell) {
    if (day.week_number === c.week_number && day.weekday === c.weekday) return
    onDrafts([...drafts.filter((x) => x.key !== day.key), { ...day, week_number: c.week_number, weekday: c.weekday }], { structural: true })
  }
  /** "Gör en egen kopia för den här dagen": the existing duplicate endpoint, then this day points at the copy (one days PUT). */
  async function ownCopy() {
    if (!live) return
    setCopyError(null)
    // The copy is made from server state: the workout's pending edits are saved first.
    const open = workoutRef.current
    if (open && !open.leave()) return
    try {
      if (open && (await open.flush()) !== 'saved') {
        setCopyError(t('common:autosave.error'))
        return
      }
      const w = await duplicateWorkout.mutateAsync(live.id)
      onDrafts(replaceWorkout(editor.drafts, day.key, { id: w.id, name: w.name, est_duration_min: w.est_duration_min, exercise_count: w.rows.length, deleted: false }), { structural: true })
    } catch (err) {
      setCopyError(apiErrorText(err))
    }
  }

  return (
    <div data-testid="day-panel">
      <form onSubmit={(e) => { e.preventDefault(); editor.flushAll() }} onBlur={editor.flushAll} noValidate>
        <SoftCard className="space-y-4">
          <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
            <div className="min-w-0 flex-1 basis-[260px]">
              <p className="text-[0.85rem] text-muted" data-testid="day-place">
                {place}{day.is_optional ? ` · ${t('programs:days.optionalBadge')}` : ''}
              </p>
              <h2 className={`${H2} mt-0.5 [overflow-wrap:anywhere] ${workout?.deleted ? 'text-faint line-through' : ''}`} data-testid="day-title">{title}</h2>
              {day.label.trim() && workoutName ? <p className="mt-0.5 text-[0.88rem] text-muted [overflow-wrap:anywhere]">{workoutName}</p> : null}
              {live ? (
                <p className="mt-1 flex flex-wrap gap-x-4">
                  <Link to={href(`/train/build/workouts/${live.id}`)} state={linkState} className={LINK}>{t('build:days.openWorkout')}</Link>
                  <button type="button" onClick={onReplace} className={LINK}>{t('build:studio.program.swapWorkout')}</button>
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <button type="button" className={TOOL} disabled={!room} onClick={duplicate} title={room ? undefined : t('build:programs.tooMany', { max: PROGRAM_LIMITS.daysMax })}><CopyIcon size={16} />{t('build:programs.duplicateDay')}</button>
              <button type="button" className={`${TOOL} text-danger`} onClick={remove}>{t('programs:days.remove')}</button>
            </div>
          </div>

          {workout?.deleted ? (
            <div className="flex flex-wrap items-center gap-3 rounded-control bg-paper-2 px-4 py-3" data-testid="day-deleted">
              <p className="min-w-0 flex-1 text-[0.92rem] leading-[1.5] text-ink">{t('build:studio.program.deleted')}</p>
              <button type="button" className={TOOL} onClick={onReplace}>{t('build:studio.program.swapWorkout')}</button>
            </div>
          ) : null}

          {shared > 1 ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line-soft pt-3" data-testid="day-shared">
              <p className="min-w-0 flex-1 basis-[240px] text-[0.88rem] leading-[1.5] text-muted">{t('build:studio.program.shared', { count: shared })}</p>
              <button type="button" className={TOOL} onClick={() => void ownCopy()} disabled={duplicateWorkout.isPending || !room}>
                {duplicateWorkout.isPending ? t('build:studio.program.ownCopyBusy') : t('build:studio.program.ownCopy')}
              </button>
              {copyError ? <p role="alert" className="w-full text-[0.88rem] text-danger">{copyError}</p> : null}
            </div>
          ) : null}

          <div className="border-t border-line-soft pt-2">
            <button type="button" aria-expanded={details} aria-controls={`day-${day.key}-details`} onClick={() => setDetails((o) => !o)} className="flex min-h-[40px] w-full items-center justify-between gap-3 text-left text-[0.9rem] font-medium text-ink">
              {t('build:studio.program.dayDetails')}
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 text-faint transition-transform duration-200 ${details ? 'rotate-180' : ''}`}><path d="m6 9 6 6 6-6" /></svg>
            </button>
            {details ? (
              <div id={`day-${day.key}-details`} className="space-y-5 pb-2 pt-3">
                {weekly ? <DayMoveFields key={`${day.key}:${day.week_number}`} draft={day} lengthWeeks={lengthWeeks} onMoveToCell={moveToCell} /> : null}
                <DayFields draft={day} onChange={patch} error={editor.dayErrors[day.key]} />
              </div>
            ) : null}
          </div>
        </SoftCard>
      </form>

      {live ? (
        <DayWorkout key={live.id} workoutId={live.id} linkState={linkState} onStatus={onStatus} onLeft={onLeft} workoutRef={workoutRef} />
      ) : !workout ? (
        <p className="mt-6 px-1 text-[0.92rem] text-muted" data-testid="day-rest">{t('build:studio.program.restNoExercises')}</p>
      ) : null}
    </div>
  )
}

/**
 * The day's workout, edited in place (spec §8.2 + §10.4). Keyed by the workout id, so two days
 * with the same workout share one mounted editor and switching day unmounts it — its unmount
 * flush saves anything pending. A workout whose rows save is still in flight is not re-opened
 * from the cache until the save has landed ("Sparar …"), so a later edit never sends a list
 * without the in-flight change.
 */
function DayWorkout({ workoutId, linkState, onStatus, onLeft, workoutRef }: {
  workoutId: string
  linkState: { from: FromState }
  onStatus: (s: AutosaveStatus) => void
  onLeft: (flush: () => Promise<AutosaveStatus>) => void
  workoutRef: MutableRefObject<DayWorkoutHandle | null>
}) {
  const { t } = useTranslation('build')
  const { orgId } = useActiveOrg()
  const saving = useIsMutating({ mutationKey: workoutRowsMutationKey(orgId, workoutId) }) > 0
  // the guard gates the MOUNT only: once open, the editor's own saves never unmount it
  const [ready, setReady] = useState(!saving)
  if (!ready && !saving) setReady(true)
  const q = useWorkout(orgId, workoutId)

  let body
  if (!ready) body = <p className="text-[0.92rem] text-muted" role="status" data-testid="day-workout-saving">{t('build:studio.program.saving')}</p>
  else if (q.isLoading) body = <p className="text-[0.92rem] text-muted" role="status">{t('build:studio.program.loading')}</p>
  else if (!q.data) body = <p className="text-[0.92rem] text-danger" role="alert">{t('build:studio.program.loadFailed')}</p>
  else return <DayWorkoutLoaded key={q.data.id} workout={q.data} linkState={linkState} onStatus={onStatus} onLeft={onLeft} workoutRef={workoutRef} />
  return <div className="mt-10">{body}</div>
}

function DayWorkoutLoaded({ workout, linkState, onStatus, onLeft, workoutRef }: {
  workout: Workout
  linkState: { from: FromState }
  onStatus: (s: AutosaveStatus) => void
  onLeft: (flush: () => Promise<AutosaveStatus>) => void
  workoutRef: MutableRefObject<DayWorkoutHandle | null>
}) {
  const { t } = useTranslation(['build', 'workouts'])
  const href = useOrgHref()
  const editor = useWorkoutEditor(workout)
  const selection = useRowSelection()
  const [, setSel] = selection
  const saved = editor.status === 'saved'
  const totals = totalsView(workout.coach, editor.drafts.length)
  const warnings = saved ? warningsByKey(workout, editor.drafts) : []
  const [blocked, setBlocked] = useState(false)
  const invalid = Object.keys(editor.rowErrors).length > 0
  if (blocked && !invalid) setBlocked(false)

  // the top bar's chip and its retry speak for this workout too
  useEffect(() => { onStatus(editor.status) }, [editor.status, onStatus])
  const editorRef = useRef(editor)
  useLayoutEffect(() => { editorRef.current = editor })
  // closing: this workout's last save is handed to the studio, whose chip follows it to the end
  useEffect(() => () => {
    onStatus('saved')
    onLeft(editorRef.current.flushAll)
  }, [onStatus, onLeft])
  useLayoutEffect(() => {
    const handle: DayWorkoutHandle = {
      flush: () => editorRef.current.flushAll(),
      leave: () => {
        const bad = editorRef.current.drafts.find((d) => validateDraft(d))
        if (!bad) return true
        setBlocked(true)
        setSel(selectOnly(bad.key, { name: true }))
        return false
      },
    }
    workoutRef.current = handle
    return () => { if (workoutRef.current === handle) workoutRef.current = null }
  }, [workoutRef, setSel])

  return (
    <div className="mt-8 pt-6" onBlur={editor.flushAll} data-testid="day-workout">
      {editor.actionError ? <p role="alert" className="mb-4 text-[0.9rem] text-danger">{editor.actionError}</p> : null}
      {blocked ? <p role="alert" className="mb-4 text-[0.9rem] font-medium text-danger" data-testid="day-leave-blocked">{t('build:studio.program.fixBeforeLeave')}</p> : null}
      <RowsPane
        editor={editor}
        workout={workout}
        selection={selection}
        exerciseHref={(exerciseId) => href(`/train/build/exercises/${exerciseId}`)}
        linkState={linkState}
      />
      {editor.drafts.length > 0 ? (
        <div className={`mt-5 space-y-2 transition-opacity duration-200 ${saved ? '' : 'opacity-60'}`} data-testid="day-coach">
          <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
            {totals.minutes > 0 ? <span className={FACT}>{t('build:studio.totals.estimated', { n: totals.minutes })}</span> : null}
            {totals.sets > 0 ? <span className={FACT}>{t('build:studio.totals.sets', { count: totals.sets })}</span> : null}
            <span className={FACT}>{t('build:studio.totals.exercises', { count: totals.exercises })}</span>
            {!saved ? <span className="text-[0.82rem] text-muted">{t('build:studio.totals.stale')}</span> : null}
          </div>
          {warnings.length ? (
            <ul className="space-y-0.5">
              {warnings.map((w, i) => (
                <li key={`${w.key}-${w.code}-${i}`}>
                  <button type="button" onClick={() => setSel(selectOnly(w.key, { expand: true, field: WARNING_FIELD[w.code] ?? null }))} className="flex w-full gap-2 rounded-control px-2 py-1.5 text-left text-[0.88rem] leading-[1.45] text-ink hover:bg-paper-2" data-testid="day-warning">
                    <span className="mt-[7px] h-2 w-2 shrink-0 rounded-full bg-rest-ink" aria-hidden="true" />
                    <span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-semibold">{w.exercise}</span> — {t(`build:studio.warnings.${w.code}`, { defaultValue: t('build:studio.warnings.unknown') })}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
