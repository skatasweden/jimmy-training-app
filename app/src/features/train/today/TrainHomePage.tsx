import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { formatShortDate, itemMeta, itemName, progressLabel } from '@/lib/schedule'
import { formatTime, sessionTitle } from '@/lib/session'
import { apiErrorText } from '@/lib/api-errors'
import { localToday, useMyAssignments, useSelfAssign, type Assignment, type PlanItem } from '@/hooks/useAssignments'
import { useCompletePlanItem, useSkipPlanItem } from '@/hooks/usePlan'
import { useAbandonSession, useMySessions, useStartSession, type SessionListItem } from '@/hooks/useSessions'
import { Badge } from '@/components/ui/Badge'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { CoverImage } from '@/components/media/CoverImage'
import { PlanItemRow } from '../plan/PlanItemRow'
import { PlanItemPanel } from '../plan/PlanItemPanel'
import { SkipPanel } from '../plan/SkipPanel'
import { DoSomethingElseSheet } from '../plan/DoSomethingElseSheet'

/** The secondary actions under a primary button: a real 48px outlined target, never a bare text link (Erik 2026-11-22: "easier to tap"). */
const QUIET_ACTION = 'flex min-h-[48px] items-center justify-center rounded border border-line px-3 text-center text-[0.95rem] font-medium text-ink transition-colors duration-200 hover:border-ink active:bg-paper-2 [touch-action:manipulation]'

/**
 * The athlete's home ("Idag"): one card per open assignment, driven by the server-computed queue
 * (spec §4.1). NÄSTA is the ONE next item (workout or rest marker) with ONE primary action —
 * "Starta passet" (POST assignment_id + plan_item_id → the session page) or, for a rest marker,
 * "Klar" (completes without a session) — plus two quiet actions: "Hoppa över" (expands an inline
 * reason panel, never an overlay) and "Gör ett annat ▸" (opens the ONE sheet: favourites, other
 * plan items, all workouts). KOMMANDE previews the next four queued items with a row panel
 * (start/skip/move up/done outside/move date/remove) and a "Visa alla" link to the program page.
 * VALFRITT lists items the athlete can do any time. Jimmy's coach note sits below. If a session is
 * already in progress, the resume card comes first and every start action is hidden (an athlete is
 * in one pass at a time — spec D3/D20); skip stays available. Completion lives at PAGE level (not
 * inside the assignment card): any mutation that returns an assignment with status 'completed'
 * (from the card's own next-item actions or from a KOMMANDE row's panel) calls `onCompleted`, and
 * the celebration card (Börja om / Hitta ett nytt program) renders independent of the /mine list —
 * so it survives the list refetch that the completing mutation itself triggers (which can drop the
 * now-completed assignment from /mine within the same round-trip). No open assignment (and no
 * pending celebration) → a calm sentence + a link to the org's programs. Never a coach page.
 */
export function TrainHomePage() {
  const { t } = useTranslation(['assignments', 'sessions', 'org', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const mine = useMyAssignments(orgId)
  const open = useMySessions(orgId, { status: 'in_progress', limit: '1' })
  const list = mine.data ?? []
  const inProgress = open.data?.[0] ?? null
  const [finished, setFinished] = useState<Assignment | null>(null)

  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-6">{t('org:train.title')}</h1>
      {inProgress ? <ResumeCard orgId={orgId} session={inProgress} /> : null}
      {finished ? <CompletionCard orgId={orgId} assignment={finished} onDismiss={() => setFinished(null)} /> : null}
      {mine.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {mine.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(mine.error)}</p> : null}
      {mine.data && list.length === 0 && !finished ? (
        <EmptyState text={t('org:train.empty')} action={<Link to={href('/train/programs')} className={buttonClass({ variant: 'ghost' })}>{t('assignments:today.browse')}</Link>} />
      ) : null}
      <div className="space-y-10">
        {list.map((a) => <AssignmentCard key={a.id} orgId={orgId} assignment={a} startBlocked={!!inProgress} onCompleted={setFinished} />)}
      </div>
    </>
  )
}

function ResumeCard({ orgId, session: s }: { orgId: string; session: SessionListItem }) {
  const { t, i18n } = useTranslation(['sessions', 'common'])
  const href = useOrgHref()
  const abandon = useAbandonSession(orgId)
  const [confirm, setConfirm] = useState(false)
  return (
    <section className="mb-10 rounded border border-accent/40 p-5 animate-fade-up" data-testid="resume-card">
      <p className="eyebrow eyebrow--faint mb-1">{t('sessions:session.resumeTitle')}</p>
      <p className="font-display text-[1.6rem] leading-[1.1] text-ink">{sessionTitle(s, t)}</p>
      <p className="mt-1 font-mono text-[0.8rem] tracking-[0.04em] uppercase text-faint">
        {s.program ? `${s.program.name} · ` : ''}{t('sessions:session.startedAt', { time: formatTime(s.started_at, i18n.language) })} · {t('sessions:session.progressShort', { done: s.summary.rows_logged, total: s.summary.rows_total })}
      </p>
      <div className="mt-4 space-y-3">
        <Link to={href(`/train/session/${s.id}`)} className={buttonClass({ size: 'athlete' })}>{t('sessions:actions.resume')}</Link>
        {!confirm ? (
          <button type="button" onClick={() => setConfirm(true)} className="block min-h-[44px] w-full text-center text-[0.9rem] text-muted hover:text-danger [touch-action:manipulation]">{t('sessions:actions.abandon')}</button>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Button type="button" variant="ghost" size="athlete" onClick={() => setConfirm(false)}>{t('common:actions.cancel')}</Button>
            <Button type="button" variant="danger" size="athlete" onClick={() => void abandon.mutateAsync(s.id).catch(() => undefined)} loading={abandon.isPending}>{t('sessions:actions.abandon')}</Button>
          </div>
        )}
      </div>
    </section>
  )
}

/** Page-level completion card (spec §4.1) — deliberately independent of the /mine list, which the
 * completing mutation's own invalidation can empty out within the same round-trip. */
function CompletionCard({ orgId, assignment: a, onDismiss }: { orgId: string; assignment: Assignment; onDismiss: () => void }) {
  const { t } = useTranslation(['assignments', 'common'])
  const href = useOrgHref()
  const selfAssign = useSelfAssign(orgId)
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
    <section className="mb-10 rounded border border-accent/40 p-5 space-y-4 animate-fade-up" data-testid="completion-card">
      <p className="font-display text-[1.4rem] leading-[1.15] text-ink">{t('assignments:queue.finishedTitle', { name: a.program?.name ?? '' })}</p>
      <div className="space-y-3">
        <Button type="button" size="athlete" loading={selfAssign.isPending} onClick={() => void onRestart()}>{t('assignments:queue.restart')}</Button>
        <Link to={href('/train/programs')} className={buttonClass({ variant: 'ghost', size: 'athlete' })}>{t('assignments:queue.findNew')}</Link>
      </div>
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
    </section>
  )
}

function AssignmentCard({ orgId, assignment: a, startBlocked, onCompleted }: { orgId: string; assignment: Assignment; startBlocked: boolean; onCompleted: (next: Assignment) => void }) {
  const { t, i18n } = useTranslation(['assignments', 'sessions', 'common'])
  const href = useOrgHref()
  const navigate = useNavigate()
  const start = useStartSession(orgId)
  const skip = useSkipPlanItem(orgId, a.id)
  const done = useCompletePlanItem(orgId, a.id)
  const [error, setError] = useState<string | null>(null)
  const [skipOpen, setSkipOpen] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [openRow, setOpenRow] = useState<string | null>(null)
  const plan = a.plan

  function fail(err: unknown) {
    const code = err instanceof ApiError ? err.code : 'generic'
    if (code === 'session_in_progress') {
      const open = (err instanceof ApiError ? (err.body as { session_id?: string } | undefined) : undefined)?.session_id
      if (open) { navigate(href(`/train/session/${open}`)); return }
    }
    const sessionCodes = ['workout_unavailable', 'rest_day', 'session_in_progress', 'not_active', 'not_in_progress']
    const queueCodes = ['item_not_planned', 'plan_changed', 'item_not_removable']
    if (sessionCodes.includes(code)) { setError(t(`sessions:errors.${code}`)); return }
    if (queueCodes.includes(code)) { setError(t(`assignments:queue.errors.${code}`)); return }
    setError(t('assignments:queue.errors.generic'))
  }
  function afterMutation(next: Assignment) {
    if (next.status === 'completed') onCompleted(next)
  }
  async function onStart(item: PlanItem) {
    setError(null)
    setSheetOpen(false)
    setOpenRow(null)
    try {
      const session = await start.mutateAsync({ assignment_id: a.id, plan_item_id: item.id })
      navigate(href(`/train/session/${session.id}`))
    } catch (err) { fail(err) }
  }
  async function onStartWorkout(workoutId: string) {
    setError(null)
    setSheetOpen(false)
    try {
      const session = await start.mutateAsync({ workout_id: workoutId })
      navigate(href(`/train/session/${session.id}`))
    } catch (err) { fail(err) }
  }
  async function onSkipNext(reason: string | null) {
    if (!plan?.next) return
    setError(null)
    try { afterMutation(await skip.mutateAsync({ itemId: plan.next.id, reason })); setSkipOpen(false) } catch (err) { fail(err) }
  }
  async function onRestDone(item: PlanItem) {
    setError(null)
    try { afterMutation(await done.mutateAsync({ itemId: item.id })) } catch (err) { fail(err) }
  }

  const upcomingPreview = plan?.upcoming.slice(0, 4) ?? []

  return (
    <section className="animate-fade-up" data-testid="assignment-card">
      <div className="flex items-baseline justify-between gap-4 border-b border-line pb-3">
        <Link to={href(`/train/program/${a.id}`)} className="font-display text-[1.35rem] leading-[1.15] text-ink hover:text-accent transition-colors duration-[250ms]">{a.program?.name ?? '—'}</Link>
        <span className="font-mono text-[0.78rem] tracking-[0.04em] uppercase text-faint shrink-0">{a.status === 'paused' ? t('assignments:status.paused') : progressLabel(plan, t)}</span>
      </div>

      {a.status === 'paused' ? <p className="mt-4 text-[0.95rem] text-muted">{t('assignments:today.paused')}</p> : null}

      {a.status === 'active' && plan ? (
        <div className="mt-4 space-y-6">
          {plan.total_required === 0 ? <p className="text-[0.95rem] text-muted">{t('assignments:today.noPlan')}</p> : null}
          {plan.phase === 'upcoming' && plan.next_date ? <p className="text-[0.95rem] text-muted">{t('assignments:today.upcoming', { date: formatShortDate(plan.next_date, i18n.language) })}</p> : null}
          {plan.phase === 'ended' && plan.total_required > 0 ? <p className="text-[0.95rem] text-muted">{t('assignments:today.ended')}</p> : null}

          {plan.next ? (
            <div className="rounded border border-line p-5" data-testid="next-card">
              <p className="eyebrow eyebrow--faint mb-2">{t('assignments:queue.next')}</p>
              {plan.mode === 'weekly' && plan.next.scheduled_date ? (
                <p className="mb-1 font-mono text-[0.8rem] uppercase tracking-[0.04em] text-faint">
                  {plan.next.scheduled_date < localToday()
                    ? t('assignments:queue.fromDate', { date: formatShortDate(plan.next.scheduled_date, i18n.language) })
                    : formatShortDate(plan.next.scheduled_date, i18n.language)}
                </p>
              ) : null}
              <button type="button" onClick={() => setOpenRow(openRow === plan.next!.id ? null : plan.next!.id)} className="w-full text-left [touch-action:manipulation]" aria-expanded={openRow === plan.next.id}>
                {plan.next.workout?.cover_url ? <CoverImage variant="card" url={plan.next.workout.cover_url} name={plan.next.workout.name} className="mb-4" /> : null}
                <div className="flex items-start gap-4">
                  {plan.next.workout && !plan.next.workout.cover_url ? <CoverImage variant="thumb" url={null} name={plan.next.workout.name} /> : null}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-display text-[1.6rem] leading-[1.1] text-ink">{itemName(plan.next, t)}</p>
                      {!plan.next.workout ? <Badge variant="faint">{t('assignments:day.rest')}</Badge> : null}
                    </div>
                    {itemMeta(plan.next, t) ? <p className="mt-2 font-mono text-[0.85rem] tracking-[0.02em] text-faint">{itemMeta(plan.next, t)}</p> : null}
                    {plan.next.notes ? <p className="mt-3 text-[0.95rem] leading-[1.6] text-muted whitespace-pre-line">{plan.next.notes}</p> : null}
                  </div>
                </div>
              </button>
              {openRow === plan.next.id ? (
                <div className="mt-4"><PlanItemPanel orgId={orgId} assignmentId={a.id} plan={plan} item={plan.next} startBlocked={startBlocked} onStart={(i) => void onStart(i)} onClose={() => setOpenRow(null)} onChanged={afterMutation} /></div>
              ) : skipOpen ? (
                <div className="mt-4"><SkipPanel pending={skip.isPending} onCancel={() => setSkipOpen(false)} onSkip={(r) => void onSkipNext(r)} /></div>
              ) : (
                <div className="mt-5 space-y-2">
                  {plan.next.workout && !startBlocked ? (
                    <Button type="button" size="athlete" onClick={() => void onStart(plan.next!)} loading={start.isPending}>{t('sessions:actions.start')}</Button>
                  ) : null}
                  {!plan.next.workout ? (
                    <Button type="button" size="athlete" onClick={() => void onRestDone(plan.next!)} loading={done.isPending}>{t('assignments:queue.restDone')}</Button>
                  ) : null}
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setSkipOpen(true)} className={QUIET_ACTION}>{t('assignments:queue.skip')}</button>
                    <button type="button" onClick={() => setSheetOpen(true)} className={QUIET_ACTION}>{t('assignments:queue.somethingElse')}</button>
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {upcomingPreview.length > 0 ? (
            <div>
              <p className="eyebrow eyebrow--faint mb-2">{t('assignments:queue.upcoming')}</p>
              <ul className="border-t border-line list-none p-0 m-0">
                {upcomingPreview.map((i) => (
                  <li key={i.id} className="border-b border-line" data-testid="upcoming-row">
                    <button type="button" onClick={() => setOpenRow(openRow === i.id ? null : i.id)} className="flex min-h-[64px] w-full items-center py-3 text-left [touch-action:manipulation]" aria-expanded={openRow === i.id}>
                      <PlanItemRow item={i} />
                    </button>
                    {openRow === i.id ? (
                      <div className="pb-3"><PlanItemPanel orgId={orgId} assignmentId={a.id} plan={plan} item={i} startBlocked={startBlocked} onStart={(x) => void onStart(x)} onClose={() => setOpenRow(null)} onChanged={afterMutation} /></div>
                    ) : null}
                  </li>
                ))}
              </ul>
              {plan.upcoming.length > upcomingPreview.length ? (
                <Link to={href(`/train/program/${a.id}`)} className="link-arrow mt-2 inline-flex min-h-[44px] items-center">{t('assignments:queue.showAll', { count: plan.upcoming.length })}</Link>
              ) : null}
            </div>
          ) : null}

          {plan.optional.length > 0 ? (
            <div>
              <p className="eyebrow eyebrow--faint mb-2">{t('assignments:queue.optionalTitle')}</p>
              <ul className="border-t border-line list-none p-0 m-0">
                {plan.optional.map((i) => (
                  <li key={i.id} className="flex min-h-[56px] items-center justify-between gap-3 border-b border-line py-2">
                    <span className="min-w-0"><PlanItemRow item={i} /></span>
                    {i.workout && !startBlocked ? <Button type="button" variant="ghost" onClick={() => void onStart(i)}>{t('assignments:queue.startNow')}</Button> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {a.notes ? (
            <div className="border-l-2 border-line pl-4">
              <p className="eyebrow eyebrow--faint mb-1">{t('assignments:today.coachNote')}</p>
              <p className="text-[0.95rem] leading-[1.6] text-ink whitespace-pre-line">{a.notes}</p>
            </div>
          ) : null}
          {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
        </div>
      ) : null}

      <div className="mt-4">
        <Link to={href(`/train/program/${a.id}`)} className="link-arrow inline-flex min-h-[44px] items-center">{t('assignments:actions.viewPlan')}</Link>
      </div>

      {sheetOpen && plan ? (
        <DoSomethingElseSheet orgId={orgId} assignmentId={a.id} plan={plan} startBlocked={startBlocked} onStartWorkout={(w) => void onStartWorkout(w)} onStartItem={(i) => void onStart(i)} onClose={() => setSheetOpen(false)} />
      ) : null}
    </section>
  )
}
