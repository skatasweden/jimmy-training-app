import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { dayMeta, dayName, formatShortDate, progressLabel } from '@/lib/schedule'
import { useAdvanceAssignment, useMyAssignments, type Assignment } from '@/hooks/useAssignments'
import type { ProgramDay } from '@/hooks/usePrograms'
import { Badge } from '@/components/ui/Badge'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'

/**
 * The athlete's home ("Idag"): one card per open assignment — program name, where you are, and
 * the server-computed next day (workout or rest marker, exercises · minutes, Jimmy's note).
 * Sequence programs: the ONE primary action is "Markera som klar" (advance — the same cursor
 * engine slice 7's session-complete will call; a workout day gets "Starta passet" then). Weekly
 * programs show today's cell or the next planned date. No open assignment → a calm sentence +
 * a link to the org's programs. Never a coach page (DESIGN_SYSTEM athlete rule 1).
 */
export function TrainHomePage() {
  const { t } = useTranslation(['assignments', 'org', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const mine = useMyAssignments(orgId)
  const list = mine.data ?? []

  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-6">{t('org:train.title')}</h1>
      {mine.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {mine.isError ? <p className="text-[0.9rem] text-danger">{t('common:error.generic')}</p> : null}
      {mine.data && list.length === 0 ? (
        <EmptyState text={t('org:train.empty')} action={<Link to={href('/train/programs')} className={buttonClass({ variant: 'ghost' })}>{t('assignments:today.browse')}</Link>} />
      ) : null}
      <div className="space-y-10">
        {list.map((a) => <AssignmentCard key={a.id} orgId={orgId} assignment={a} />)}
      </div>
    </>
  )
}

function AssignmentCard({ orgId, assignment: a }: { orgId: string; assignment: Assignment }) {
  const { t, i18n } = useTranslation(['assignments', 'common'])
  const href = useOrgHref()
  const advance = useAdvanceAssignment(orgId)
  const [error, setError] = useState<string | null>(null)
  const s = a.schedule

  async function onAdvance(day: ProgramDay) {
    setError(null)
    try {
      await advance.mutateAsync({ assignmentId: a.id, programDayId: day.id })
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'generic'
      setError(t(`assignments:errors.${['cursor_moved', 'not_active'].includes(code) ? code : 'generic'}`))
    }
  }

  return (
    <section className="animate-fade-up" data-testid="assignment-card">
      <div className="flex items-baseline justify-between gap-4 border-b border-line pb-3">
        <Link to={href(`/train/program/${a.id}`)} className="font-display text-[1.35rem] leading-[1.15] text-ink hover:text-accent transition-colors duration-[250ms]">{a.program?.name ?? '—'}</Link>
        <span className="font-mono text-[0.78rem] tracking-[0.04em] uppercase text-faint shrink-0">{a.status === 'paused' ? t('assignments:status.paused') : progressLabel(s, t)}</span>
      </div>

      {a.status === 'paused' ? <p className="mt-4 text-[0.95rem] text-muted">{t('assignments:today.paused')}</p> : null}
      {a.status === 'active' && s ? (
        <div className="mt-4 space-y-4">
          {s.phase === 'ended' ? <p className="text-[0.95rem] text-muted">{s.progress.total === 0 ? t('assignments:today.noPlan') : s.mode === 'weekly' ? t('assignments:today.endedWeekly') : t('assignments:today.ended')}</p> : null}
          {s.phase === 'upcoming' && s.next_date ? <p className="text-[0.95rem] text-muted">{t('assignments:today.upcoming', { date: formatShortDate(s.next_date, i18n.language) })}</p> : null}
          {s.mode === 'weekly' && s.phase === 'active' && s.today.length === 0 && s.next_date ? (
            <p className="text-[0.95rem] text-muted">{t('assignments:today.restToday')} {t('assignments:today.nextOn', { date: formatShortDate(s.next_date, i18n.language) })}</p>
          ) : null}
          {(s.mode === 'sequence' ? (s.next ? [s.next] : []) : s.today).map((day) => (
            <DayCard key={day.id} day={day} />
          ))}
          {s.mode === 'weekly' && s.today.length === 0 && s.next && s.phase !== 'ended' ? <DayCard day={s.next} muted /> : null}
          {a.notes ? (
            <div className="border-l-2 border-line pl-4">
              <p className="eyebrow eyebrow--faint mb-1">{t('assignments:today.coachNote')}</p>
              <p className="text-[0.95rem] leading-[1.6] text-ink whitespace-pre-line">{a.notes}</p>
            </div>
          ) : null}
          {s.mode === 'sequence' && s.next ? (
            <Button type="button" size="athlete" onClick={() => void onAdvance(s.next as ProgramDay)} loading={advance.isPending}>
              {s.next.workout ? t('assignments:actions.advance') : t('assignments:actions.advanceRest')}
            </Button>
          ) : null}
          {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
        </div>
      ) : null}
      <div className="mt-4">
        <Link to={href(`/train/program/${a.id}`)} className="link-arrow inline-flex min-h-[44px] items-center">{t('assignments:actions.viewPlan')}</Link>
      </div>
    </section>
  )
}

function DayCard({ day, muted = false }: { day: ProgramDay; muted?: boolean }) {
  const { t } = useTranslation('assignments')
  const meta = dayMeta(day, t)
  return (
    <div className={`rounded border border-line p-5 ${muted ? 'opacity-70' : ''}`} data-testid="day-card">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-display text-[1.6rem] leading-[1.1] text-ink">{dayName(day, t)}</p>
        {!day.workout ? <Badge variant="faint">{t('day.rest')}</Badge> : null}
        {day.is_optional ? <Badge variant="faint">{t('day.optional')}</Badge> : null}
      </div>
      {meta ? <p className="mt-2 font-mono text-[0.85rem] tracking-[0.02em] text-faint">{meta}</p> : null}
      {day.notes ? <p className="mt-3 text-[0.95rem] leading-[1.6] text-muted whitespace-pre-line">{day.notes}</p> : null}
    </div>
  )
}
