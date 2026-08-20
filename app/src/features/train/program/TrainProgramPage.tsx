import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { dayMeta, dayName, formatShortDate, isDayDone, isOpen, progressLabel } from '@/lib/schedule'
import { useAssignment, useAssignmentTransition, type Assignment, type Transition } from '@/hooks/useAssignments'
import type { ProgramDay } from '@/hooks/usePrograms'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { CoverImage } from '@/components/media/CoverImage'

/**
 * `/train/program/:assignmentId` — the whole plan for one assignment. Sequence: "Dag N" rows with
 * a done mark up to the cursor and the next one highlighted. Weekly: week headings with stacked
 * weekday rows, today's cell marked. Pausa / Återuppta / Avsluta for the athlete's own assignment
 * (inline confirm on Avsluta). Stacked, no grid, no horizontal scroll (athlete rule 5).
 */
export function TrainProgramPage() {
  const { assignmentId } = useParams<{ assignmentId: string }>()
  const { t, i18n } = useTranslation(['assignments', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const q = useAssignment(orgId, assignmentId)
  const a = q.data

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
            {' · '}{a.status === 'active' ? progressLabel(a.schedule, t) : t(`assignments:status.${a.status}`)}
          </p>
          <CoverImage variant="hero" url={a.program?.cover_url} name={a.program?.name ?? ''} className="mb-6" />
          <Actions orgId={orgId} assignment={a} />
          <div className="mt-8">
            {(a.days ?? []).length === 0 ? <EmptyState text={t('assignments:plan.empty')} /> : a.program?.schedule_mode === 'weekly' ? <WeeklyPlan a={a} /> : <SequencePlan a={a} />}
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

function DayLine({ day, done, current, todayMark }: { day: ProgramDay; done?: boolean; current?: boolean; todayMark?: boolean }) {
  const { t } = useTranslation('assignments')
  const meta = dayMeta(day, t)
  return (
    <li className={`border-b border-line py-4 flex items-start gap-4 ${done ? 'opacity-55' : ''}`} data-testid="plan-day" aria-current={current ? 'step' : undefined}>
      <span className={`font-mono text-[0.8rem] tracking-[0.04em] uppercase w-[3.5rem] shrink-0 pt-1 ${done ? 'text-accent' : current ? 'text-ink' : 'text-faint'}`}>
        {done ? `✓ ${t('plan.done')}` : day.sequence_index !== null ? t('plan.dayN', { n: day.sequence_index }) : t(`weekday.${day.weekday ?? 1}`).slice(0, 3)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`text-[1.05rem] leading-[1.3] ${current ? 'font-medium text-ink' : 'text-ink'}`}>{dayName(day, t)}</span>
          {!day.workout ? <Badge variant="faint">{t('day.rest')}</Badge> : null}
          {day.is_optional ? <Badge variant="faint">{t('day.optional')}</Badge> : null}
          {todayMark ? <Badge variant="accent">{t('plan.todayMarker')}</Badge> : null}
        </div>
        {meta ? <p className="mt-1 font-mono text-[0.8rem] tracking-[0.02em] text-faint">{meta}</p> : null}
        {day.notes ? <p className="mt-2 text-[0.9rem] leading-[1.55] text-muted whitespace-pre-line">{day.notes}</p> : null}
      </div>
    </li>
  )
}

function SequencePlan({ a }: { a: Assignment }) {
  const nextId = a.schedule?.next?.id ?? null
  return (
    <ul className="border-t border-line list-none p-0 m-0" data-testid="sequence-plan">
      {(a.days ?? []).map((d) => <DayLine key={d.id} day={d} done={isDayDone(d, a.schedule)} current={d.id === nextId} />)}
    </ul>
  )
}

function WeeklyPlan({ a }: { a: Assignment }) {
  const { t } = useTranslation('assignments')
  const weeks = a.program?.length_weeks ?? 0
  const s = a.schedule
  return (
    <div className="space-y-8" data-testid="weekly-plan">
      {Array.from({ length: weeks }, (_, i) => i + 1).map((week) => {
        const days = (a.days ?? []).filter((d) => d.week_number === week)
        return (
          <section key={week}>
            <p className={`eyebrow mb-2 ${s?.week === week ? '' : 'eyebrow--faint'}`}>{t('plan.week', { n: week })}</p>
            {days.length === 0 ? <p className="text-[0.9rem] text-faint border-t border-line pt-3">—</p> : (
              <ul className="border-t border-line list-none p-0 m-0">
                {days.map((d) => <DayLine key={d.id} day={d} todayMark={s?.week === week && s?.weekday === d.weekday} current={s?.next?.id === d.id} />)}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}
