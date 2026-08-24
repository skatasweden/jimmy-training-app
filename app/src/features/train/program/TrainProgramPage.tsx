import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { formatShortDate, isOpen, progressLabel } from '@/lib/schedule'
import { useAssignment, useAssignmentTransition, type Assignment, type PlanItem, type Transition } from '@/hooks/useAssignments'
import { usePlan } from '@/hooks/usePlan'
import { useMySessions, useStartSession } from '@/hooks/useSessions'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { CoverImage } from '@/components/media/CoverImage'
import { PlanList } from '../plan/PlanList'

/**
 * `/train/program/:assignmentId` — the whole plan-queue for one assignment (spec §4.2): Klara
 * (collapsed) · Nästa · Kommande · Valfria, shared with the coach's plan page via PlanList.
 * Pausa / Återuppta / Avsluta for the athlete's own assignment (inline confirm on Avsluta).
 * Stacked, no grid, no horizontal scroll (athlete rule 5).
 */
export function TrainProgramPage() {
  const { assignmentId } = useParams<{ assignmentId: string }>()
  const { t, i18n } = useTranslation(['assignments', 'sessions', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const navigate = useNavigate()
  const q = useAssignment(orgId, assignmentId)
  const a = q.data
  const planQ = usePlan(orgId, assignmentId)
  const open = useMySessions(orgId, { status: 'in_progress', limit: '1' })
  const start = useStartSession(orgId)
  const startBlocked = (open.data?.length ?? 0) > 0
  const [startError, setStartError] = useState<string | null>(null)

  async function onStart(item: PlanItem) {
    if (!assignmentId) return
    setStartError(null)
    try {
      const session = await start.mutateAsync({ assignment_id: assignmentId, plan_item_id: item.id })
      navigate(href(`/train/session/${session.id}`))
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'generic'
      if (code === 'session_in_progress') {
        const openId = err instanceof ApiError ? (err.body as { session_id?: string } | undefined)?.session_id : undefined
        if (openId) { navigate(href(`/train/session/${openId}`)); return }
      }
      const sessionCodes = ['workout_unavailable', 'rest_day', 'session_in_progress', 'not_active', 'not_in_progress']
      setStartError(t(`sessions:errors.${sessionCodes.includes(code) ? code : 'generic'}`))
    }
  }

  return (
    <>
      <Link to={href('/train')} className="link-arrow inline-flex min-h-[44px] items-center">{t('common:actions.back')}</Link>
      {q.isLoading ? <p className="mt-4 text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {q.isError ? <div className="mt-4"><EmptyState text={t('assignments:plan.notFound')} /></div> : null}
      {a ? (
        <>
          <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-3 mb-2">{a.program?.name ?? '—'}</h1>
          <p className="font-mono text-[0.85rem] tracking-[0.02em] text-faint mb-6">
            {t('assignments:plan.startDate', { date: formatShortDate(a.start_date, i18n.language) })}
            {' · '}{a.status === 'active' ? progressLabel(a.plan, t) : t(`assignments:status.${a.status}`)}
          </p>
          <CoverImage variant="hero" url={a.program?.cover_url} name={a.program?.name ?? ''} className="mb-6" />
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
                  startBlocked={startBlocked}
                  onStart={(i) => void onStart(i)}
                  sessionHref={(id) => href(`/train/history/${id}`)}
                />
              )
            ) : planQ.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
            {startError ? <p role="alert" className="mt-4 text-[0.9rem] text-danger">{startError}</p> : null}
          </div>
        </>
      ) : null}
    </>
  )
}

function Actions({ orgId, assignment: a }: { orgId: string; assignment: Assignment }) {
  const { t } = useTranslation(['assignments', 'common'])
  const transition = useAssignmentTransition(orgId)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!isOpen(a)) return null
  async function run(tr: Transition) {
    setError(null)
    setConfirming(false)
    try { await transition.mutateAsync({ assignmentId: a.id, transition: tr }) } catch (err) {
      setError(err instanceof ApiError && err.code === 'invalid_transition' ? t('assignments:errors.invalid_transition') : t('assignments:errors.generic'))
    }
  }
  return (
    <div className="flex flex-col gap-3" data-testid="plan-actions">
      {confirming ? (
        <>
          <p className="text-[0.95rem] text-muted">{t('assignments:actions.completeConfirm', { name: a.program?.name ?? '' })}</p>
          <Button type="button" variant="danger" size="athlete" onClick={() => void run('complete')} loading={transition.isPending}>{t('assignments:actions.complete')}</Button>
          <Button type="button" variant="ghost" size="athlete" onClick={() => setConfirming(false)}>{t('common:actions.cancel')}</Button>
        </>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {a.status === 'active' ? <Button type="button" variant="ghost" size="athlete" onClick={() => void run('pause')} loading={transition.isPending}>{t('assignments:actions.pause')}</Button> : null}
          {a.status === 'paused' ? <Button type="button" variant="ghost" size="athlete" onClick={() => void run('resume')} loading={transition.isPending}>{t('assignments:actions.resume')}</Button> : null}
          <Button type="button" variant="ghost" size="athlete" onClick={() => setConfirming(true)}>{t('assignments:actions.complete')}</Button>
        </div>
      )}
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
    </div>
  )
}
