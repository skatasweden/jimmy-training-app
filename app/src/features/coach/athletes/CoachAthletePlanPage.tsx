import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { progressLabel } from '@/lib/schedule'
import { useAssignment } from '@/hooks/useAssignments'
import { usePlan } from '@/hooks/usePlan'
import { useMembers } from '@/hooks/useMembers'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { PlanList } from '@/features/train/plan/PlanList'

/**
 * `/coach/athletes/:userId/plan/:assignmentId` — the coach edits ONE athlete's queue with the
 * SAME PlanList the athlete sees (spec §4.4): skip / reorder / add / done / move; the server
 * stamps source='coach'. Starts never happen here (a coach cannot train as the athlete) — the
 * panel hides start via startBlocked. Done items link to the coach session page.
 */
export function CoachAthletePlanPage() {
  const { userId = '', assignmentId = '' } = useParams<{ userId: string; assignmentId: string }>()
  const { t } = useTranslation(['assignments', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const members = useMembers(orgId)
  const member = members.data?.find((m) => m.user_id === userId) ?? null
  const q = useAssignment(orgId, assignmentId)
  const planQ = usePlan(orgId, assignmentId)
  const a = q.data
  // The assignment is fetched by id alone — a stale/mistyped :assignmentId belonging to a
  // DIFFERENT athlete must never render that athlete's plan under this :userId. Treat it exactly
  // like "not found": nothing but the back link + the calm sentence.
  const mismatch = !!a && a.athlete_user_id !== userId
  return (
    <div>
      <Link to={href(`/coach/athletes/${userId}`)} className="link-arrow">{t('common:actions.back')}</Link>
      {!mismatch ? (
        <>
          <div className="mt-6">
            <PageHeader title={member?.display_name || '…'} eyebrow={a ? (a.program?.name ?? '—') : undefined} />
          </div>
          {a ? <p className="-mt-4 mb-6 font-mono text-[0.85rem] tracking-[0.02em] text-faint">{progressLabel(a.plan, t)}</p> : null}
        </>
      ) : null}
      {q.isError || mismatch ? <EmptyState text={t('assignments:plan.notFound')} /> : null}
      {a && planQ.data && !mismatch ? (
        <PlanList
          orgId={orgId}
          assignmentId={assignmentId}
          plan={planQ.data}
          canEdit={a.status === 'active'}
          startBlocked
          onStart={() => undefined}
          sessionHref={(id) => href(`/coach/athletes/${userId}/sessions/${id}`)}
        />
      ) : null}
      {(planQ.isLoading || q.isLoading) && !mismatch ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
    </div>
  )
}
