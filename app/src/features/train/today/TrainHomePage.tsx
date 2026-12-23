import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { formatShortDate, itemMeta, itemName, progressLabel } from '@/lib/schedule'
import { formatTime, sessionTitle } from '@/lib/session'
import { apiErrorText } from '@/lib/api-errors'
import { localToday, useAssignment, useAssignmentTransition, useMyAssignments, useSelfAssign, type Assignment, type PlanItem } from '@/hooks/useAssignments'
import { useCompletePlanItem, useSkipPlanItem } from '@/hooks/usePlan'
import { useEndSession, useMySessions, useSession, useStartSession, type SessionListItem } from '@/hooks/useSessions'
import { useStartFlow } from '@/features/train/session/useStartFlow'
import { useWorkout, type Prescription } from '@/hooks/useWorkouts'
import { summarizeTargets, supersetLabels } from '@/lib/prescription'
import { blockLetter, formatDetails, formatTitle, rowBlocks } from '@/lib/wod'
import { Sheet } from '@/components/ui/Sheet'
import { CARD, FACT, PRIMARY, PRIMARY_ON_GREEN, QUIET, QUIET_ICON, QUIET_TIGHT } from '@/components/soft/soft'
import { PlanItemPanel } from '../plan/PlanItemPanel'
import { SkipPanel } from '../plan/SkipPanel'
import { DoSomethingElseSheet } from '../plan/DoSomethingElseSheet'
import { useSwitchProgram } from '../programs/useSwitchProgram'
import { OpenQuestionsCard } from '../history/SessionQuestions'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useContentName } from '@/hooks/useContentName'

/**
 * The athlete's home ("Idag"), as soft cards. One program at a time (spec 2026-12-23 §E): the
 * active one, or — nothing active but something paused — one quiet card with the way back to it
 * (other paused programs are under Program → Mina). Driven by the server-computed queue: the NEXT
 * item is one big card — the picture, the name, what it holds (time, exercises,
 * sets, and a peek at the exercises themselves) and ONE green action: "Starta passet" (→ the
 * session page) or, for a rest marker, "Klar". Under it two quiet pills ("Hoppa över" opens an
 * inline reason panel; "Gör ett annat" opens the sheet of favourites, other plan items and all
 * workouts) and "Mer" (the item's other moves, in a sheet). SEDAN is a row of small cards you
 * swipe sideways — the next four items (never a rest day that has passed; today's workout first when
 * the big card is an older one); tapping one opens its moves. VALFRITT lists what can be
 * done any time. A session in progress comes first as the resume card and hides every start
 * action (an athlete is in one pass at a time). Completion lives at PAGE level: any mutation that
 * returns an assignment with status 'completed' calls `onCompleted`, and a session finished in the
 * player arrives with router state `{ finishedAssignmentId }`; the celebration card renders
 * independent of the /mine list — so it survives the refetch that drops the assignment.
 * No open assignment (and no celebration) → one calm sentence + a link to the programs.
 */
export function TrainHomePage() {
  const { t, i18n } = useTranslation(['assignments', 'sessions', 'org', 'common'])
  const names = useContentName()
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const mine = useMyAssignments(orgId)
  const open = useMySessions(orgId, { status: 'in_progress', limit: '1' })
  const inProgress = open.data?.[0] ?? null
  const [finished, setFinished] = useState<Assignment | null>(null)
  const trained = useTrainedProgram(orgId)
  const done = finished ?? trained.completed
  const active = mine.data?.find((a) => a.status === 'active' && a.id !== done?.id) ?? null
  const paused = active ? null : (mine.data ?? []).filter((a) => a.status === 'paused' && a.id !== done?.id).sort((a, b) => (b.paused_at ?? '').localeCompare(a.paused_at ?? ''))[0] ?? null
  const today = new Intl.DateTimeFormat(i18n.language, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())

  return (
    <>
      <header className="mb-6 mt-5">
        <p className="text-[0.95rem] text-muted first-letter:uppercase">{today}</p>
        <h1 className="mt-1 text-[clamp(2.2rem,1.7rem+2vw,2.8rem)]">{t('org:train.title')}</h1>
      </header>
      {inProgress ? <ResumeCard orgId={orgId} session={inProgress} /> : null}
      {!inProgress ? <OpenQuestionsCard orgId={orgId} /> : null}
      {done ? <CompletionCard orgId={orgId} assignment={done} onDismiss={() => { setFinished(null); trained.dismiss() }} /> : null}
      {mine.isLoading ? <p className="text-[0.95rem] text-muted">{t('common:loading')}</p> : null}
      {mine.isError ? <p className="text-[0.95rem] text-danger">{apiErrorText(mine.error)}</p> : null}
      {mine.data && !active && !paused && !done && !trained.loading ? (
        <div className={`${CARD} p-6 text-center`}>
          <p className="mx-auto max-w-[30ch] text-[1.05rem] leading-[1.5] text-ink">{t('org:train.empty')}</p>
          <Link to={href('/train/programs')} className={`${PRIMARY} mt-5`}>{t('assignments:today.browse')}</Link>
        </div>
      ) : null}
      {active ? <AssignmentCard key={active.id} orgId={orgId} assignment={active} onCompleted={setFinished} /> : null}
      {paused ? <PausedCard orgId={orgId} assignment={paused} /> : null}
    </>
  )
}

/**
 * The program of the session that was just finished in the player (router state
 * `{ finishedAssignmentId }`): when that session was the last one, the program is completed and
 * gone from /mine, so it is read by itself. The router state is used up at once — going back or
 * reloading never celebrates again.
 */
function useTrainedProgram(orgId: string) {
  const location = useLocation()
  const navigate = useNavigate()
  const [id, setId] = useState(() => (location.state as { finishedAssignmentId?: string | null } | null)?.finishedAssignmentId ?? undefined)
  useEffect(() => {
    if (id) navigate(`${location.pathname}${location.search}`, { replace: true, state: null })
    // once, for the state the page was opened with
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const q = useAssignment(orgId, id)
  return {
    completed: q.data?.status === 'completed' ? q.data : null,
    loading: !!id && q.isFetching,
    dismiss: () => setId(undefined),
  }
}

/** Nothing active, something paused: its name, where you were, and the way back. No question — nothing is switched off. */
function PausedCard({ orgId, assignment: a }: { orgId: string; assignment: Assignment }) {
  const { t, i18n } = useTranslation(['assignments', 'common'])
  const names = useContentName()
  const href = useOrgHref()
  const transition = useAssignmentTransition(orgId)
  const [error, setError] = useState<string | null>(null)

  async function onResume() {
    setError(null)
    try { await transition.mutateAsync({ assignmentId: a.id, transition: 'resume' }) } catch (err) { setError(apiErrorText(err)) }
  }

  return (
    <section className={`${CARD} p-5`} data-testid="paused-card">
      <p className="text-[0.9rem] tabular-nums text-muted">{[t('assignments:status.paused'), progressLabel(a.plan, t, i18n.language)].filter(Boolean).join(' · ')}</p>
      <Link to={href(`/train/program/${a.id}`)} className="mt-1 block font-display text-[1.25rem] font-semibold leading-[1.2] text-ink">{a.program ? names.program(a.program) : '—'}</Link>
      <button type="button" disabled={transition.isPending} onClick={() => void onResume()} className={`${QUIET} mt-4 w-full`}>{transition.isPending ? t('common:loading') : t('assignments:actions.resume')}</button>
      {error ? <p role="alert" className="mt-3 text-[0.95rem] text-danger">{error}</p> : null}
    </section>
  )
}

/** A thin rounded bar: how far through something you are. */
function Bar({ done, total, className = '' }: { done: number; total: number; className?: string }) {
  return (
    <div className={`h-1.5 overflow-hidden rounded-full bg-paper-3 ${className}`} role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
      <div className="h-full rounded-full bg-accent transition-[width] duration-500 ease-out" style={{ width: `${total > 0 ? Math.min(100, (done / total) * 100) : 0}%` }} />
    </div>
  )
}

function ResumeCard({ orgId, session: s }: { orgId: string; session: SessionListItem }) {
  const { t, i18n } = useTranslation(['sessions', 'common'])
  const names = useContentName()
  const href = useOrgHref()
  const end = useEndSession(orgId)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // the list does not say whether the session has photos; asked for only when the question is
  const detail = useSession(orgId, confirm ? s.id : undefined)

  async function onDiscard() {
    setError(null)
    try { await end.mutateAsync({ sessionId: s.id, how: 'discard' }) } catch (err) { setError(apiErrorText(err)) }
  }
  return (
    <section className="mb-8 rounded-card bg-accent p-5 text-paper shadow-card" data-testid="resume-card">
      <p className="text-[0.9rem] font-medium text-paper/75">{t('sessions:session.resumeTitle')}</p>
      <p className="mt-1 font-display text-[1.7rem] font-semibold leading-[1.1]">{sessionTitle(s, t, names)}</p>
      <p className="mt-2 text-[0.9rem] tabular-nums text-paper/75">
        {[s.program?.name, t('sessions:session.startedAt', { time: formatTime(s.started_at, i18n.language) }), t('sessions:session.progressShort', { done: s.summary.rows_logged, total: s.summary.rows_total })].filter(Boolean).join(' · ')}
      </p>
      <div className="mt-5 space-y-2">
        <Link to={href(`/train/session/${s.id}`)} className={PRIMARY_ON_GREEN}>{t('sessions:actions.resume')}</Link>
        {!confirm ? (
          <button type="button" onClick={() => setConfirm(true)} className="block min-h-[48px] w-full text-center text-[0.95rem] text-paper/75 [touch-action:manipulation]">{t('sessions:player.discard')}</button>
        ) : (
          <>
            <p className="pt-2 text-[0.95rem] leading-[1.5] text-paper">{t('sessions:player.discardConfirm')}{(detail.data?.media?.length ?? 0) > 0 ? ` ${t('sessions:actions.abandonMedia')}` : ''}</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setConfirm(false)} className="flex min-h-[48px] items-center justify-center rounded-full border border-paper/30 px-4 text-[0.95rem] font-medium text-paper [touch-action:manipulation]">{t('common:actions.cancel')}</button>
              <button type="button" disabled={end.isPending} onClick={() => void onDiscard()} className="flex min-h-[48px] items-center justify-center rounded-full bg-paper px-4 text-[0.95rem] font-semibold text-danger [touch-action:manipulation]">{t('sessions:player.discardYes')}</button>
            </div>
            {error ? <p role="alert" className="text-[0.95rem] text-paper">{error}</p> : null}
          </>
        )}
      </div>
    </section>
  )
}

/** Page-level completion card — deliberately independent of the /mine list, which the
 * completing mutation's own invalidation can empty out within the same round-trip. */
function CompletionCard({ orgId, assignment: a, onDismiss }: { orgId: string; assignment: Assignment; onDismiss: () => void }) {
  const { t } = useTranslation(['assignments', 'common'])
  const names = useContentName()
  const href = useOrgHref()
  const selfAssign = useSelfAssign(orgId)
  const swap = useSwitchProgram(orgId)
  const [error, setError] = useState<string | null>(null)

  async function onRestart() {
    setError(null)
    try {
      await selfAssign.mutateAsync({ program_id: a.program_id })
      onDismiss()
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'generic'
      const known = ['item_not_planned', 'plan_changed', 'item_not_removable', 'not_active']
      setError(t(`assignments:queue.errors.${known.includes(code) ? code : 'generic'}`))
    }
  }

  return (
    <section className={`${CARD} mb-8 space-y-4 p-6`} data-testid="completion-card">
      <p className="font-display text-[1.6rem] font-semibold leading-[1.15] text-ink">{t('assignments:queue.finishedTitle', { name: a.program ? names.program(a.program) : '' })}</p>
      <div className="space-y-2">
        <button type="button" disabled={selfAssign.isPending} onClick={() => swap.begin(a.program_id, () => void onRestart())} className={PRIMARY}>{selfAssign.isPending ? t('common:loading') : t('assignments:queue.restart')}</button>
        <Link to={href('/train/programs')} className={`${QUIET} w-full`}>{t('assignments:queue.findNew')}</Link>
      </div>
      {error ? <p role="alert" className="text-[0.95rem] text-danger">{error}</p> : null}
      {swap.sheet}
    </section>
  )
}

/** What the next workout holds: the first exercises with what each asks for — the overview before you start. */
function WorkoutPeek({ orgId, workoutId }: { orgId: string; workoutId: string }) {
  const exName = useExerciseName()
  const { t } = useTranslation(['assignments', 'workouts'])
  const names = useContentName()
  const q = useWorkout(orgId, workoutId)
  const rows = q.data?.rows ?? []
  if (rows.length === 0) return null
  const blocks = rowBlocks(rows, q.data?.blocks)
  // A1, A2 before the names of a superset; a letter that is on one row only is no superset
  const labels = supersetLabels(rows.map((r) => r.superset_group))
  const letters = rows.map((r) => blockLetter(r.superset_group))
  const labelOf = new Map(rows.map((r, i) => [r.id, letters.filter((l) => l === letters[i]).length > 1 ? labels[i] : null]))
  const shown = blocks.slice(0, 5)
  const hidden = blocks.slice(5).reduce((sum, b) => sum + b.rows.length, 0)
  return (
    <ul className="m-0 mt-4 list-none space-y-2.5 rounded-control bg-paper p-4" data-testid="workout-peek">
      {shown.map(({ format, rows: [r, ...others] }) => format ? (
        // a block with a clock: what kind it is, then its exercises on one line
        <li key={r.id} data-testid="peek-block">
          <span className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-[0.98rem] font-medium text-ink">{formatTitle(format, [r, ...others], t as never)}</span>
            <span className="shrink-0 text-[0.88rem] tabular-nums text-muted">{formatDetails(format, [r, ...others], t as never).split(' · ')[0]}</span>
          </span>
          <span className="mt-0.5 line-clamp-2 text-[0.88rem] leading-[1.4] text-muted">{[r, ...others].map((x) => exName(x.exercise)).join(' · ')}</span>
        </li>
      ) : (
        <li key={r.id} className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-[0.98rem] font-medium text-ink">
            {labelOf.get(r.id) ? <span className="mr-2 font-semibold text-accent">{labelOf.get(r.id)}</span> : null}
            {exName(r.exercise)}
          </span>
          <span className="shrink-0 text-[0.88rem] tabular-nums text-muted">{summarizeTargets(r.prescription, t as never)}</span>
        </li>
      ))}
      {hidden > 0 ? <li className="text-[0.88rem] text-muted">{t('assignments:today.more', { count: hidden })}</li> : null}
    </ul>
  )
}

function AssignmentCard({ orgId, assignment: a, onCompleted }: { orgId: string; assignment: Assignment; onCompleted: (next: Assignment) => void }) {
  const { t, i18n } = useTranslation(['assignments', 'sessions', 'common'])
  const names = useContentName()
  const href = useOrgHref()
  const start = useStartSession(orgId)
  const flow = useStartFlow(orgId)
  const skip = useSkipPlanItem(orgId, a.id)
  const done = useCompletePlanItem(orgId, a.id)
  const [error, setError] = useState<string | null>(null)
  const [skipOpen, setSkipOpen] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [openItem, setOpenItem] = useState<PlanItem | null>(null)
  const plan = a.plan
  const next = plan?.next ?? null
  const nextWorkout = useWorkout(orgId, next?.workout?.id)

  function fail(err: unknown) {
    const code = err instanceof ApiError ? err.code : 'generic'
    const sessionCodes = ['workout_unavailable', 'rest_day', 'session_in_progress', 'not_active', 'not_in_progress']
    const queueCodes = ['item_not_planned', 'plan_changed', 'item_not_removable']
    if (sessionCodes.includes(code)) { setError(t(`sessions:errors.${code}`)); return }
    if (queueCodes.includes(code)) { setError(t(`assignments:queue.errors.${code}`)); return }
    setError(t('assignments:queue.errors.generic'))
  }
  function afterMutation(updated: Assignment) {
    if (updated.status === 'completed') onCompleted(updated)
  }
  async function onStart(item: PlanItem) {
    setError(null)
    setSheetOpen(false)
    setOpenItem(null)
    await flow.begin(() => start.mutateAsync({ assignment_id: a.id, plan_item_id: item.id }), fail)
  }
  async function onStartWorkout(workoutId: string) {
    setError(null)
    setSheetOpen(false)
    await flow.begin(() => start.mutateAsync({ workout_id: workoutId }), fail)
  }
  async function onSkipNext(reason: string | null) {
    if (!next) return
    setError(null)
    try { afterMutation(await skip.mutateAsync({ itemId: next.id, reason })); setSkipOpen(false) } catch (err) { fail(err) }
  }
  async function onRestDone(item: PlanItem) {
    setError(null)
    try { afterMutation(await done.mutateAsync({ itemId: item.id })) } catch (err) { fail(err) }
  }

  // A rest day that has passed is nothing to do. With an older workout on the big card, today's stands first here.
  const today = localToday()
  const waiting = (plan?.upcoming ?? []).filter((i) => i.workout || !i.scheduled_date || i.scheduled_date >= today)
  const isTodays = (i: PlanItem) => !!i.workout && i.scheduled_date === today && !!next?.scheduled_date && next.scheduled_date < today
  const upcomingPreview = [...waiting.filter(isTodays), ...waiting.filter((i) => !isTodays(i))].slice(0, 4)
  const totals = nextWorkout.data?.coach?.totals
  const minutes = next?.workout?.est_duration_min ?? (totals && totals.estimated_s > 0 ? Math.max(1, Math.round(totals.estimated_s / 60)) : null)

  return (
    <section data-testid="assignment-card">
      <div className="mb-4">
        <div className="flex items-baseline justify-between gap-4">
          <Link to={href(`/train/program/${a.id}`)} className="min-w-0 truncate font-display text-[1.25rem] font-semibold leading-[1.2] text-ink">{a.program ? names.program(a.program) : '—'}</Link>
          {/* not before the start: the line under the header says "Börjar …" already */}
          {plan?.phase !== 'upcoming' ? <span className="shrink-0 text-[0.9rem] tabular-nums text-muted">{progressLabel(plan, t, i18n.language)}</span> : null}
        </div>
        {plan && plan.total_required > 0 ? <Bar done={plan.done_count} total={plan.total_required} className="mt-3" /> : null}
      </div>

      {plan ? (
        <div className="space-y-8">
          {plan.total_required === 0 ? <p className={`${CARD} p-5 text-[1rem] text-muted`}>{t('assignments:today.noPlan')}</p> : null}
          {plan.phase === 'upcoming' && plan.next_date ? <p className="text-[1rem] text-muted">{t('assignments:today.upcoming', { date: formatShortDate(plan.next_date, i18n.language) })}</p> : null}
          {plan.phase === 'ended' && plan.total_required > 0 ? <p className={`${CARD} p-5 text-[1rem] text-ink`}>{t('assignments:today.ended')}</p> : null}

          {next ? (
            <div className={`${CARD} overflow-hidden`} data-testid="next-card">
              {next.workout?.cover_url ? (
                <div className="aspect-[16/10] w-full bg-paper-3" data-testid="cover-card">
                  <img src={next.workout.cover_url} alt="" className="h-full w-full object-cover" decoding="async" />
                </div>
              ) : null}
              <div className="p-5">
                <p className="text-[0.9rem] font-semibold text-accent">
                  {t('assignments:queue.next')}
                  {plan.mode === 'weekly' && next.scheduled_date ? (
                    <span className="font-normal text-muted"> · {next.scheduled_date < today
                      ? t('assignments:queue.fromDate', { date: formatShortDate(next.scheduled_date, i18n.language) })
                      : formatShortDate(next.scheduled_date, i18n.language)}</span>
                  ) : null}
                </p>
                <p className="mt-1 font-display text-[2rem] font-semibold leading-[1.05] tracking-[-0.02em] text-ink">{itemName(next, t, names)}</p>
                {next.workout ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {minutes ? <span className={FACT}>{t('assignments:today.aboutMinutes', { n: minutes })}</span> : null}
                    <span className={FACT}>{t('assignments:day.exercises', { count: next.workout.exercise_count })}</span>
                    {totals && totals.steps > 0 ? <span className={FACT}>{t('assignments:today.sets', { count: totals.steps })}</span> : null}
                  </div>
                ) : <p className="mt-2 text-[1rem] text-muted">{t('assignments:today.restDay')}</p>}
                {next.notes ? <p className="mt-3 text-[0.98rem] leading-[1.55] text-muted whitespace-pre-line">{next.notes}</p> : null}
                {next.workout ? <WorkoutPeek orgId={orgId} workoutId={next.workout.id} /> : null}

                {skipOpen ? (
                  <div className="mt-5"><SkipPanel pending={skip.isPending} onCancel={() => setSkipOpen(false)} onSkip={(r) => void onSkipNext(r)} /></div>
                ) : (
                  <div className="mt-5 space-y-2">
                    {next.workout ? (
                      <button type="button" disabled={flow.busy} onClick={() => void onStart(next)} className={PRIMARY}>{flow.busy ? t('common:loading') : t('sessions:actions.start')}</button>
                    ) : null}
                    {!next.workout ? (
                      <button type="button" disabled={done.isPending} onClick={() => void onRestDone(next)} className={PRIMARY}>{done.isPending ? t('common:loading') : t('assignments:queue.restDone')}</button>
                    ) : null}
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setSkipOpen(true)} className={QUIET_TIGHT}>{t('assignments:queue.skip')}</button>
                      <button type="button" onClick={() => setSheetOpen(true)} className={QUIET_TIGHT}>{t('assignments:queue.somethingElse')}</button>
                      <button type="button" onClick={() => setOpenItem(next)} className={QUIET_ICON} aria-label={t('assignments:today.moreActions')}>
                        <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6" fill="currentColor" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /><circle cx="19" cy="12" r="1.6" fill="currentColor" /></svg>
                      </button>
                    </div>
                  </div>
                )}
                {error ? <p role="alert" className="mt-3 text-[0.95rem] text-danger">{error}</p> : null}
              </div>
            </div>
          ) : null}

          {upcomingPreview.length > 0 ? (
            <div>
              <div className="mb-3 flex items-baseline justify-between gap-4">
                <h2 className="font-display text-[1.25rem] font-semibold leading-none">{t('assignments:queue.upcoming')}</h2>
                {plan.upcoming.length > upcomingPreview.length ? (
                  <Link to={href(`/train/program/${a.id}`)} className="flex min-h-[44px] items-center text-[0.95rem] font-medium text-accent underline decoration-accent/30 underline-offset-4">{t('assignments:queue.showAll', { count: plan.upcoming.length })}</Link>
                ) : null}
              </div>
              <ul className="-mx-5 my-0 flex list-none snap-x snap-mandatory scroll-px-5 gap-3 overflow-x-auto px-5 pb-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-swipe-own="">
                {upcomingPreview.map((i) => (
                  <li key={i.id} className="w-[168px] shrink-0 snap-start" data-testid="upcoming-row">
                    <button type="button" onClick={() => setOpenItem(i)} className={`${CARD} block h-full w-full overflow-hidden text-left transition-transform duration-150 active:scale-[0.98] [touch-action:manipulation]`}>
                      <UpcomingMedia item={i} />
                      <span className="block p-3.5">
                        <span className="block truncate text-[1rem] font-semibold leading-[1.25] text-ink">{itemName(i, t, names)}</span>
                        <span className="mt-1 block truncate text-[0.85rem] text-muted">
                          {i.scheduled_date ? (i.scheduled_date === today ? t('assignments:plan.todayMarker') : formatShortDate(i.scheduled_date, i18n.language)) : itemMeta(i, t) || t('assignments:today.restDay')}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {plan.optional_now.length > 0 ? (
            <div>
              <h2 className="mb-3 font-display text-[1.25rem] font-semibold leading-none">{t('assignments:queue.optionalTitle')}</h2>
              <ul className={`${CARD} m-0 list-none divide-y divide-line-soft p-0`}>
                {plan.optional_now.map((i) => (
                  <li key={i.id} className="flex min-h-[68px] items-center justify-between gap-3 px-4 py-3">
                    <span className="min-w-0">
                      <span className="block truncate text-[1rem] font-semibold text-ink">{itemName(i, t, names)}</span>
                      {itemMeta(i, t) ? <span className="block truncate text-[0.85rem] text-muted">{itemMeta(i, t)}</span> : null}
                    </span>
                    {i.workout ? <button type="button" onClick={() => void onStart(i)} className={`${QUIET} shrink-0`}>{t('assignments:queue.startNow')}</button> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {a.notes ? (
            <div className="rounded-card bg-accent-tint p-5">
              <p className="text-[0.9rem] font-semibold text-accent">{t('assignments:today.coachNote')}</p>
              <p className="mt-1 text-[1rem] leading-[1.55] text-ink whitespace-pre-line">{a.notes}</p>
            </div>
          ) : null}
        </div>
      ) : null}

      {openItem && plan ? (
        <Sheet label={itemName(openItem, t, names)} closeLabel={t('common:actions.close')} onClose={() => setOpenItem(null)}>
          <div className="pt-4">
            <PlanItemPanel orgId={orgId} assignmentId={a.id} plan={plan} item={openItem} onStart={(x) => void onStart(x)} onClose={() => setOpenItem(null)} onChanged={afterMutation} />
          </div>
        </Sheet>
      ) : null}
      {sheetOpen && plan ? (
        <DoSomethingElseSheet orgId={orgId} assignmentId={a.id} plan={plan} onStartWorkout={(w) => void onStartWorkout(w)} onStartItem={(i) => void onStart(i)} onClose={() => setSheetOpen(false)} />
      ) : null}
      {flow.sheet}
    </section>
  )
}

/** The top of a small upcoming card: the workout's picture, or — without one — a tinted tile with its place in the queue (a rest day is sand, like a rest on the clock). */
function UpcomingMedia({ item }: { item: PlanItem }) {
  if (item.workout?.cover_url) {
    return <span className="block aspect-[16/10] w-full bg-paper-3"><img src={item.workout.cover_url} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" /></span>
  }
  return (
    <span className={`flex aspect-[16/10] w-full items-end p-3 ${item.workout ? 'bg-accent-tint text-accent' : 'bg-rest text-rest-ink'}`} aria-hidden="true">
      <span className="font-display text-[2rem] font-semibold leading-none tabular-nums">{item.position}</span>
    </span>
  )
}
