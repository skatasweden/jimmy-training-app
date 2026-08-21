import { useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { dayMeta, dayName, formatShortDate, progressLabel } from '@/lib/schedule'
import { formatTime, sessionTitle } from '@/lib/session'
import { apiErrorText } from '@/lib/api-errors'
import { useAdvanceAssignment, useMyAssignments, type Assignment } from '@/hooks/useAssignments'
import { useAbandonSession, useMySessions, useStartSession, type SessionListItem } from '@/hooks/useSessions'
import type { ProgramDay } from '@/hooks/usePrograms'
import { Badge } from '@/components/ui/Badge'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { CoverImage } from '@/components/media/CoverImage'

/**
 * The athlete's home ("Idag"): one card per open assignment — program name, where you are, and
 * the server-computed next day (workout or rest marker, exercises · minutes, Jimmy's note).
 * A workout day's ONE primary action is "Starta passet" (POST /api/sessions → the session page);
 * a rest marker keeps "Vila — klar" (advance); a sequence workout day also offers the small
 * secondary "Markera som klar utan att logga" (advance — the skip/recovery path). If a session is
 * already in progress, a resume card comes first and every start button is hidden (an athlete is
 * in one pass at a time — spec D3/D20). Weekly programs show today's cell or the next planned
 * date. No open assignment → a calm sentence + a link to the org's programs. Never a coach page.
 */
export function TrainHomePage() {
  const { t } = useTranslation(['assignments', 'sessions', 'org', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const mine = useMyAssignments(orgId)
  const open = useMySessions(orgId, { status: 'in_progress', limit: '1' })
  const list = mine.data ?? []
  const inProgress = open.data?.[0] ?? null

  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-6">{t('org:train.title')}</h1>
      {inProgress ? <ResumeCard orgId={orgId} session={inProgress} /> : null}
      {mine.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {mine.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(mine.error)}</p> : null}
      {mine.data && list.length === 0 ? (
        <EmptyState text={t('org:train.empty')} action={<Link to={href('/train/programs')} className={buttonClass({ variant: 'ghost' })}>{t('assignments:today.browse')}</Link>} />
      ) : null}
      <div className="space-y-10">
        {list.map((a) => <AssignmentCard key={a.id} orgId={orgId} assignment={a} startBlocked={!!inProgress} />)}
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

function AssignmentCard({ orgId, assignment: a, startBlocked }: { orgId: string; assignment: Assignment; startBlocked: boolean }) {
  const { t, i18n } = useTranslation(['assignments', 'sessions', 'common'])
  const href = useOrgHref()
  const navigate = useNavigate()
  const advance = useAdvanceAssignment(orgId)
  const start = useStartSession(orgId)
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

  async function onStart(day: ProgramDay) {
    setError(null)
    try {
      const session = await start.mutateAsync({ assignment_id: a.id, program_day_id: day.id })
      navigate(href(`/train/session/${session.id}`))
    } catch (err) {
      if (err instanceof ApiError && err.code === 'session_in_progress') {
        const open = (err.body as { session_id?: string } | undefined)?.session_id
        if (open) { navigate(href(`/train/session/${open}`)); return }
      }
      const code = err instanceof ApiError ? err.code : 'generic'
      setError(t(`sessions:errors.${['session_in_progress', 'not_active', 'rest_day', 'workout_unavailable'].includes(code) ? code : 'generic'}`))
    }
  }

  const days = s ? (s.mode === 'sequence' ? (s.next ? [s.next] : []) : s.today) : []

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
          {days.map((day) => (
            <DayCard key={day.id} day={day}>
              {day.workout && !startBlocked ? (
                <Button type="button" size="athlete" onClick={() => void onStart(day)} loading={start.isPending}>{t('sessions:actions.start')}</Button>
              ) : null}
              {!day.workout && s.mode === 'sequence' ? (
                <Button type="button" size="athlete" onClick={() => void onAdvance(day)} loading={advance.isPending}>{t('assignments:actions.advanceRest')}</Button>
              ) : null}
              {day.workout && s.mode === 'sequence' && !startBlocked ? (
                <button type="button" onClick={() => void onAdvance(day)} disabled={advance.isPending} className="block min-h-[44px] w-full text-center text-[0.9rem] text-muted hover:text-ink [touch-action:manipulation]">
                  {t('sessions:actions.advanceWithout')}
                </button>
              ) : null}
            </DayCard>
          ))}
          {s.mode === 'weekly' && s.today.length === 0 && s.next && s.phase !== 'ended' ? <DayCard day={s.next} muted /> : null}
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
    </section>
  )
}

function DayCard({ day, muted = false, children }: { day: ProgramDay; muted?: boolean; children?: ReactNode }) {
  const { t } = useTranslation('assignments')
  const meta = dayMeta(day, t)
  return (
    <div className={`rounded border border-line p-5 ${muted ? 'opacity-70' : ''}`} data-testid="day-card">
      <div className="flex items-start gap-4">
        {day.workout ? <CoverImage variant="thumb" url={day.workout.cover_url} name={day.workout.name} /> : null}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-display text-[1.6rem] leading-[1.1] text-ink">{dayName(day, t)}</p>
            {!day.workout ? <Badge variant="faint">{t('day.rest')}</Badge> : null}
            {day.is_optional ? <Badge variant="faint">{t('day.optional')}</Badge> : null}
          </div>
          {meta ? <p className="mt-2 font-mono text-[0.85rem] tracking-[0.02em] text-faint">{meta}</p> : null}
          {day.notes ? <p className="mt-3 text-[0.95rem] leading-[1.6] text-muted whitespace-pre-line">{day.notes}</p> : null}
        </div>
      </div>
      {children ? <div className="mt-5 space-y-2">{children}</div> : null}
    </div>
  )
}
