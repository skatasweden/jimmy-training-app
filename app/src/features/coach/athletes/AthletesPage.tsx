import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { progressLabel } from '@/lib/schedule'
import { apiErrorText } from '@/lib/api-errors'
import { useMembers, type Member } from '@/hooks/useMembers'
import { useAssignments, type Assignment } from '@/hooks/useAssignments'
import { Badge } from '@/components/ui/Badge'
import { buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { Row, Rows } from '@/components/ui/Rows'

/**
 * `/coach/athletes` — every member of the org as a hairline row (name · role · current program +
 * position, or "Inget program"). Tapping a row opens the athlete page. Members are the driver
 * (a removed member's assignments stay in the DB but are not listed here — D16).
 */
export function AthletesPage() {
  const { t } = useTranslation(['assignments', 'org', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const members = useMembers(orgId)
  const open = useAssignments(orgId, { status: 'open' })
  const byUser = useMemo(() => {
    const m = new Map<string, Assignment[]>()
    for (const a of open.data ?? []) m.set(a.athlete_user_id, [...(m.get(a.athlete_user_id) ?? []), a])
    return m
  }, [open.data])
  const list = useMemo(() => {
    const roleOrder = { athlete: 0, coach: 1, owner: 2 } as const
    return [...(members.data ?? [])].sort((a, b) => roleOrder[a.role] - roleOrder[b.role] || a.display_name.localeCompare(b.display_name, 'sv'))
  }, [members.data])

  return (
    <>
      <PageHeader title={t('assignments:athletes.title')} eyebrow={members.data ? t('assignments:athletes.count', { count: list.length }) : undefined} />
      {members.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
      {members.isError || open.isError ? <p className="text-[0.85rem] text-danger">{apiErrorText(members.error ?? open.error)}</p> : null}
      {members.data && list.length === 0 ? <EmptyState text={t('assignments:athletes.empty')} /> : null}
      {list.length > 0 ? (
        <Rows className="animate-fade-up">
          {list.map((m) => (
            <AthleteRow key={m.user_id} member={m} assignments={byUser.get(m.user_id) ?? []} to={href(`/coach/athletes/${m.user_id}`)} />
          ))}
        </Rows>
      ) : null}
    </>
  )
}

function AthleteRow({ member, assignments, to }: { member: Member; assignments: Assignment[]; to: string }) {
  const { t } = useTranslation(['assignments', 'org'])
  const active = assignments.filter((a) => a.status === 'active')
  const shown = active[0] ?? assignments[0] ?? null
  return (
    <Row>
      <div className="min-w-0 flex flex-col gap-1">
        <Link to={to} className="font-display text-[1.2rem] leading-[1.15] text-ink hover:text-accent transition-colors duration-[250ms]">
          {member.display_name || member.email || member.user_id.slice(0, 8)}
        </Link>
        <div className="font-mono text-[0.85rem] tracking-[0.02em] text-faint">
          {t(`org:roles.${member.role}`)}
          {shown ? ` · ${shown.program?.name ?? ''} · ${progressLabel(shown.schedule, t)}` : ` · ${t('assignments:athletes.noProgram')}`}
          {assignments.length > 1 ? ` · +${assignments.length - 1}` : ''}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {shown?.status === 'paused' ? <Badge variant="faint">{t('assignments:status.paused')}</Badge> : null}
        <Link to={to} className={buttonClass({ variant: 'ghost' })}>{t('assignments:athletes.open')}</Link>
      </div>
    </Row>
  )
}
