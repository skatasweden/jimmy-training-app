import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ApiError } from '@/lib/api-client'
import { formatShortDate, isOpen, progressLabel } from '@/lib/schedule'
import { useOrgHref } from '@/lib/org-href'
import { useAssignmentTransition, type Assignment, type Transition } from '@/hooks/useAssignments'
import { Badge } from '@/components/ui/Badge'
import { Button, buttonClass } from '@/components/ui/Button'
import { Row } from '@/components/ui/Rows'

/**
 * One assignment on the coach's athlete page: program · status · start · position · next day,
 * and the actions the status allows (Pausa / Återuppta · Avsluta · Avbryt — the terminal ones
 * with an inline confirm). The server's status machine is the authority; the UI only offers
 * what it knows is legal and shows a calm sentence on 409.
 */
export function AssignmentRow({ orgId, assignment: a }: { orgId: string; assignment: Assignment }) {
  const { t, i18n } = useTranslation(['assignments', 'common'])
  const href = useOrgHref()
  const transition = useAssignmentTransition(orgId)
  const [confirming, setConfirming] = useState<Transition | null>(null)
  const [error, setError] = useState<string | null>(null)
  const open = isOpen(a)

  async function run(tr: Transition) {
    setError(null)
    setConfirming(null)
    try {
      await transition.mutateAsync({ assignmentId: a.id, transition: tr })
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'invalid_transition' ? t('assignments:errors.invalid_transition') : t('assignments:errors.generic'))
    }
  }

  const meta = [t('assignments:athlete.start', { date: formatShortDate(a.start_date, i18n.language) })]
  if (open && a.plan) meta.push(progressLabel(a.plan, t))
  const badgeVariant = a.status === 'active' ? 'accent' : a.status === 'paused' ? 'ink' : 'faint'

  return (
    <Row data-testid="assignment-row">
      <div className="min-w-0 flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`font-display text-[1.15rem] leading-[1.15] ${open ? 'text-ink' : 'text-muted'}`}>{a.program?.name ?? '—'}</span>
          <Badge variant={badgeVariant}>{t(`assignments:status.${a.status}`)}</Badge>
        </div>
        <div className="font-mono text-[0.85rem] tracking-[0.02em] text-faint">{meta.join(' · ')}</div>
        {a.notes ? <p className="text-[0.9rem] text-muted leading-[1.55]">{a.notes}</p> : null}
        {error ? <p role="alert" className="text-[0.85rem] text-danger">{error}</p> : null}
      </div>
      {open ? (
        <div className="flex flex-wrap items-center gap-2">
          {confirming ? (
            <>
              <span className="text-[0.85rem] text-muted">{t(`assignments:actions.${confirming}Confirm`, { name: a.program?.name ?? '', athlete: a.athlete.display_name })}</span>
              <Button type="button" variant="danger" onClick={() => void run(confirming)} loading={transition.isPending}>{t(`assignments:actions.${confirming}`)}</Button>
              <Button type="button" variant="ghost" onClick={() => setConfirming(null)}>{t('common:actions.cancel')}</Button>
            </>
          ) : (
            <>
              <Link to={href(`/coach/athletes/${a.athlete_user_id}/plan/${a.id}`)} className={buttonClass({ variant: 'ghost' })}>{t('assignments:athlete.viewPlan')}</Link>
              {a.status === 'active' ? <Button type="button" variant="ghost" onClick={() => void run('pause')} loading={transition.isPending}>{t('assignments:actions.pause')}</Button> : null}
              {a.status === 'paused' ? <Button type="button" variant="ghost" onClick={() => void run('resume')} loading={transition.isPending}>{t('assignments:actions.resume')}</Button> : null}
              <Button type="button" variant="ghost" onClick={() => setConfirming('complete')}>{t('assignments:actions.complete')}</Button>
              <Button type="button" variant="danger" onClick={() => setConfirming('cancel')}>{t('assignments:actions.cancel')}</Button>
            </>
          )}
        </div>
      ) : null}
    </Row>
  )
}
