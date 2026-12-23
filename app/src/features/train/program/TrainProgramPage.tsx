import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { formatShortDate, isOpen, progressLabel } from '@/lib/schedule'
import { useAssignment, useAssignmentTransition, type Assignment, type PlanItem } from '@/hooks/useAssignments'
import { usePlan } from '@/hooks/usePlan'
import { useStartSession } from '@/hooks/useSessions'
import { useStartFlow } from '@/features/train/session/useStartFlow'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { CoverImage } from '@/components/media/CoverImage'
import { PlanList } from '../plan/PlanList'
import { useStopProgram } from '../programs/useStopProgram'
import { useSwitchProgram } from '../programs/useSwitchProgram'
import { useContentName } from '@/hooks/useContentName'

/**
 * `/train/program/:assignmentId` — the whole plan-queue for one assignment (spec §4.2): Klara
 * (collapsed) · Nästa · Kommande · Valfria, shared with the coach's plan page via PlanList.
 * Pausa / Återuppta / Avsluta for the athlete's own assignment: Återuppta asks first when another
 * program is active, Avsluta asks once inline — also what to do with a session in progress.
 * Stacked, no grid, no horizontal scroll (athlete rule 5).
 */
export function TrainProgramPage() {
  const names = useContentName()
  const { assignmentId } = useParams<{ assignmentId: string }>()
  const { t, i18n } = useTranslation(['assignments', 'sessions', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const q = useAssignment(orgId, assignmentId)
  const a = q.data
  const planQ = usePlan(orgId, assignmentId)
  const start = useStartSession(orgId)
  const flow = useStartFlow(orgId)
  const [startError, setStartError] = useState<string | null>(null)

  async function onStart(item: PlanItem) {
    if (!assignmentId) return
    setStartError(null)
    await flow.begin(() => start.mutateAsync({ assignment_id: assignmentId, plan_item_id: item.id }), (err) => {
      const code = err instanceof ApiError ? err.code : 'generic'
      const sessionCodes = ['workout_unavailable', 'rest_day', 'session_in_progress', 'not_active', 'not_in_progress']
      setStartError(t(`sessions:errors.${sessionCodes.includes(code) ? code : 'generic'}`))
    })
  }

  return (
    <>
      <Link to={href('/train')} className="link-arrow inline-flex min-h-[44px] items-center">{t('common:actions.back')}</Link>
      {q.isLoading ? <p className="mt-4 text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {q.isError ? <div className="mt-4"><EmptyState text={t('assignments:plan.notFound')} /></div> : null}
      {a ? (
        <>
          <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-3 mb-2">{a.program ? names.program(a.program) : '—'}</h1>
          <p className="font-mono text-[0.85rem] tracking-[0.02em] text-faint mb-6">
            {t('assignments:plan.startDate', { date: formatShortDate(a.start_date, i18n.language) })}
            {' · '}{a.status === 'active' ? progressLabel(a.plan, t, i18n.language) : t(`assignments:status.${a.status}`)}
          </p>
          <CoverImage variant="hero" url={a.program?.cover_url} name={a.program ? names.program(a.program) : ''} className="mb-6" />
          <Actions orgId={orgId} assignment={a} />
          <div className="mt-8">
            {planQ.data ? (
              planQ.data.total_required === 0 && planQ.data.optional.length === 0 && planQ.data.finished.length === 0 ? (
                <EmptyState text={t('assignments:plan.empty')} />
              ) : (
                <PlanList
                  orgId={orgId}
                  assignmentId={a.id}
                  plan={planQ.data}
                  canEdit={a.status === 'active'}
                  onStart={(i) => void onStart(i)}
                  sessionHref={(id) => href(`/train/history/${id}`)}
                />
              )
            ) : planQ.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
            {startError ? <p role="alert" className="mt-4 text-[0.9rem] text-danger">{startError}</p> : null}
          </div>
          {flow.sheet}
        </>
      ) : null}
    </>
  )
}

function Actions({ orgId, assignment: a }: { orgId: string; assignment: Assignment }) {
  const names = useContentName()
  const { t } = useTranslation(['assignments', 'common'])
  const transition = useAssignmentTransition(orgId)
  const stop = useStopProgram(orgId, a.id)
  const swap = useSwitchProgram(orgId)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!isOpen(a)) return null
  async function run(action: () => Promise<unknown>) {
    setError(null)
    setConfirming(false)
    try { await action() } catch (err) {
      setError(err instanceof ApiError && err.code === 'invalid_transition' ? t('assignments:errors.invalid_transition') : apiErrorText(err))
    }
  }
  const pause = () => run(() => transition.mutateAsync({ assignmentId: a.id, transition: 'pause' }))
  const resume = () => run(() => transition.mutateAsync({ assignmentId: a.id, transition: 'resume' }))
  const complete = (session?: 'finish' | 'discard') => run(() => stop.stop('complete', session))
  const busy = transition.isPending || stop.pending
  return (
    <div className="flex flex-col gap-3" data-testid="plan-actions">
      {confirming ? (
        <>
          <p className="text-[0.95rem] text-muted">{t('assignments:actions.completeConfirm', { name: a.program ? names.program(a.program) : '' })}</p>
          {stop.session ? (
            <>
              <p className="text-[0.95rem] text-muted">{t('assignments:stop.session')}{stop.hasMedia ? ` ${t('assignments:stop.media')}` : ''}</p>
              <Button type="button" variant="ghost" size="athlete" onClick={() => void complete('finish')}>{t('assignments:stop.save')}</Button>
              <Button type="button" variant="danger" size="athlete" onClick={() => void complete('discard')}>{t('assignments:stop.discard')}</Button>
            </>
          ) : <Button type="button" variant="danger" size="athlete" onClick={() => void complete()}>{t('assignments:actions.complete')}</Button>}
          <Button type="button" variant="ghost" size="athlete" onClick={() => setConfirming(false)}>{t('common:actions.cancel')}</Button>
        </>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {a.status === 'active' ? <Button type="button" variant="ghost" size="athlete" onClick={() => void pause()} loading={busy}>{t('assignments:actions.pause')}</Button> : null}
          {a.status === 'paused' ? <Button type="button" variant="ghost" size="athlete" onClick={() => swap.begin(a.program_id, () => void resume())} loading={busy}>{t('assignments:actions.resume')}</Button> : null}
          <Button type="button" variant="ghost" size="athlete" onClick={() => setConfirming(true)} disabled={busy || !stop.ready}>{t('assignments:actions.complete')}</Button>
        </div>
      )}
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
      {swap.sheet}
    </div>
  )
}
