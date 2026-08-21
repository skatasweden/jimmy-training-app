import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { isOpen } from '@/lib/schedule'
import { useMembers } from '@/hooks/useMembers'
import { useAssignments } from '@/hooks/useAssignments'
import { useSessions } from '@/hooks/useSessions'
import { formatDate, sessionTitle, summaryLabel } from '@/lib/session'
import { apiErrorText } from '@/lib/api-errors'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { Rows } from '@/components/ui/Rows'
import { AssignForm } from './AssignForm'
import { AssignmentRow } from './AssignmentRow'

/**
 * `/coach/athletes/:userId` — one member: their assignments (open first, then finished) with the
 * per-row actions, and the inline "Tilldela program" panel (opened by the header button; no
 * modal). The member's name comes from the members list (no extra endpoint, D-spec §5).
 */
export function AthletePage() {
  const { userId = '' } = useParams<{ userId: string }>()
  const { t, i18n } = useTranslation(['assignments', 'sessions', 'org', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const members = useMembers(orgId)
  const member = members.data?.find((m) => m.user_id === userId) ?? null
  const list = useAssignments(orgId, { athlete_user_id: userId })
  const sessions = useSessions(orgId, { athlete_user_id: userId, limit: '20' })
  const [assigning, setAssigning] = useState(false)
  const open = useMemo(() => (list.data ?? []).filter(isOpen), [list.data])
  const finished = useMemo(() => (list.data ?? []).filter((a) => !isOpen(a)), [list.data])
  const followed = useMemo(() => new Set(open.map((a) => a.program_id)), [open])

  return (
    <div>
      <Link to={href('/coach/athletes')} className="link-arrow">{t('common:actions.back')}</Link>
      <div className="mt-6">
        <PageHeader
          title={member?.display_name || member?.email || (members.isLoading ? '…' : t('assignments:athlete.notFound'))}
          eyebrow={member ? t(`org:roles.${member.role}`) : undefined}
          actions={member && !assigning ? <Button type="button" onClick={() => setAssigning(true)}>{t('assignments:assign.title')}</Button> : null}
        />
      </div>
      {members.data && !member ? <EmptyState text={t('assignments:athlete.notFound')} /> : null}
      {member && assigning ? (
        <div className="mb-10 rounded border border-line p-5 md:p-6">
          <AssignForm orgId={orgId} athleteUserId={userId} followedProgramIds={followed} onDone={() => setAssigning(false)} />
          <button type="button" onClick={() => setAssigning(false)} className="link-arrow mt-4 cursor-pointer">{t('common:actions.cancel')}</button>
        </div>
      ) : null}
      {list.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
      {list.isError ? <p className="text-[0.85rem] text-danger">{apiErrorText(list.error)}</p> : null}
      {member && list.data ? (
        <>
          <p className="eyebrow eyebrow--faint mb-3">{t('assignments:athlete.assignments')}</p>
          {open.length === 0 ? <EmptyState text={t('assignments:athlete.empty')} /> : (
            <Rows className="animate-fade-up">{open.map((a) => <AssignmentRow key={a.id} orgId={orgId} assignment={a} />)}</Rows>
          )}
          {finished.length > 0 ? (
            <>
              <p className="eyebrow eyebrow--faint mb-3 mt-10">{t('assignments:athlete.history')}</p>
              <Rows>{finished.map((a) => <AssignmentRow key={a.id} orgId={orgId} assignment={a} />)}</Rows>
            </>
          ) : null}
          <p className="eyebrow eyebrow--faint mb-3 mt-10">{t('sessions:session.coachSessions')}</p>
          {sessions.data && sessions.data.length === 0 ? <EmptyState text={t('sessions:session.coachSessionsEmpty')} /> : null}
          {sessions.data && sessions.data.length > 0 ? (
            <Rows data-testid="coach-sessions">
              {sessions.data.map((s) => (
                <li key={s.id} className="border-b border-line">
                  <Link to={href(`/coach/athletes/${userId}/sessions/${s.id}`)} className="flex min-h-[56px] flex-col gap-1 py-4 md:flex-row md:items-center md:justify-between md:gap-8">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-[0.95rem] text-ink">{sessionTitle(s, t)}</span>
                      {s.status !== 'completed' ? <Badge variant="faint">{t(`sessions:status.${s.status}`)}</Badge> : null}
                    </span>
                    <span className="font-mono text-[0.78rem] tracking-[0.04em] uppercase text-faint">{formatDate(s.started_at, i18n.language)} · {summaryLabel(s.summary, t)}{s.rpe_session !== null ? ` · RPE ${s.rpe_session}` : ''}</span>
                  </Link>
                </li>
              ))}
            </Rows>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
