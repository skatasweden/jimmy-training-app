import { useState, type ReactNode } from 'react'
import { breakAfterSlash } from '@/lib/text'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PageColumn } from '@/components/shell/AppShell'
import { PageHeader } from '@/components/ui/PageHeader'
import { Badge } from '@/components/ui/Badge'
import { EmptyState } from '@/components/ui/EmptyState'
import { Button, buttonClass } from '@/components/ui/Button'
import { CoverImage } from '@/components/media/CoverImage'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { summarizePrescription } from '@/lib/prescription'
import { weekdayKey } from '@/lib/schedule'
import { programMeta } from '@/hooks/usePrograms'
import { useMySpace } from '@/hooks/useOrganizations'
import { spaceLanding } from '@/lib/auth'
import { useExploreProgram, useFollowProgram, type ExploreDay } from '@/hooks/useExplore'

/**
 * `/utforska/:programId` — ONE public program, read-only: days → workouts → prescriptions →
 * exercise names/descriptions/media. "Följ programmet" copies it into your own space, where you
 * can change it. Reached from "Hitta program" on the Program page; the back link returns there.
 */
export function ExploreProgramPage() {
  const { t } = useTranslation(['explore', 'programs', 'workouts', 'assignments', 'common'])
  const { programId } = useParams<{ programId: string }>()
  const detail = useExploreProgram(programId)
  const follow = useFollowProgram()
  const navigate = useNavigate()
  const space = useMySpace()
  const [followError, setFollowError] = useState<ReactNode | null>(null)
  const back = space ? `/o/${space.id}/train/programs` : '/'

  async function onFollow() {
    if (!programId) return
    setFollowError(null)
    try {
      const r = await follow.mutateAsync(programId)
      navigate(spaceLanding(r.org_id))
    } catch (err) {
      if (err instanceof ApiError && err.code === 'already_assigned') {
        setFollowError(
          <>
            {t('explore:detail.alreadyFollowing')}{' '}
            {space ? <Link to={spaceLanding(space.id)} className="link-arrow">{t('explore:detail.goToToday')}</Link> : null}
          </>,
        )
      } else {
        setFollowError(apiErrorText(err))
      }
    }
  }

  if (detail.isLoading) {
    return (
      <PageColumn column="narrow">
        <p className="mt-8 font-mono text-[0.85rem] uppercase tracking-[0.04em] text-faint">{t('common:loading')}</p>
      </PageColumn>
    )
  }
  if (detail.isError || !detail.data) {
    return (
      <PageColumn column="narrow">
        <div className="mt-8">
          <EmptyState text={t('explore:detail.notFound')} action={<Link to={back} className={buttonClass({ variant: 'ghost' })}>{t('explore:detail.back')}</Link>} />
        </div>
      </PageColumn>
    )
  }
  const p = detail.data

  return (
    <PageColumn column="narrow">
      <div className="mt-2">
        <Link to={back} className="link-arrow text-[0.85rem]">{t('explore:detail.back')}</Link>
      </div>
      <CoverImage url={p.cover_url} name={p.name} variant="hero" className="mt-4" />
      <PageHeader eyebrow={`${p.creator.name} · ${programMeta(p, (k, o) => t(`programs:${k}`, o) as string)}`} title={p.name} />
      {p.description ? <p className="mb-6 max-w-[52ch] text-[0.95rem] text-muted leading-[1.65]">{p.description}</p> : null}
      <div className="mb-10 max-w-[420px]">
        <Button size="athlete" onClick={() => void onFollow()} loading={follow.isPending}>{t('explore:detail.follow')}</Button>
        <p className="mt-2 text-[0.85rem] text-muted leading-[1.6]">{t('explore:detail.followLead')}</p>
        {followError ? <p className="mt-2 text-[0.9rem] text-danger" role="alert">{followError}</p> : null}
      </div>
      <ol className="border-t border-line">
        {p.days.map((d, i) => <DayRow key={i} day={d} index={i} />)}
      </ol>
    </PageColumn>
  )
}

function dayGutter(d: ExploreDay, index: number, t: (k: string, o?: Record<string, unknown>) => string): string {
  if (d.sequence_index !== null) return t('explore:detail.dayN', { n: d.sequence_index })
  if (d.week_number !== null && d.weekday !== null) return `${t('explore:detail.weekN', { n: d.week_number })} · ${t(`assignments:${weekdayKey(d.weekday)}`)}`
  return t('explore:detail.dayN', { n: index + 1 })
}

function DayRow({ day: d, index }: { day: ExploreDay; index: number }) {
  const { t } = useTranslation(['explore', 'programs', 'workouts', 'assignments', 'common'])
  const [open, setOpen] = useState(false)
  const name = d.workout?.name ?? d.label ?? t('explore:detail.rest')

  return (
    <li className="border-b border-line py-4">
      <button
        type="button"
        onClick={() => (d.workout ? setOpen((v) => !v) : undefined)}
        aria-expanded={d.workout ? open : undefined}
        className={`flex min-h-[44px] w-full items-center gap-4 text-left [touch-action:manipulation] ${d.workout ? 'cursor-pointer' : 'cursor-default'}`}
      >
        <span className="w-[92px] shrink-0 font-mono text-[0.72rem] uppercase tracking-[0.12em] text-faint">{dayGutter(d, index, t)}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-display text-[1.05rem] font-semibold">{name}</span>
          {d.workout?.est_duration_min ? <span className="block font-mono text-[0.8rem] tracking-[0.04em] text-faint">{t('explore:detail.minutes', { n: d.workout.est_duration_min })}</span> : null}
        </span>
        {!d.workout ? <Badge variant="faint">{t('explore:detail.rest')}</Badge> : null}
        {d.is_optional ? <Badge variant="faint">{t('explore:detail.optional')}</Badge> : null}
        {d.workout ? <span aria-hidden="true" className={`shrink-0 text-[0.7rem] text-faint transition-transform duration-200 ${open ? 'rotate-180' : ''}`}>▼</span> : null}
      </button>
      {d.notes ? <p className="mt-1 pl-[108px] text-[0.85rem] text-muted leading-[1.6]">{d.notes}</p> : null}
      {open && d.workout ? (
        <div className="mt-3 space-y-4 border-t border-line-soft pt-3 md:pl-[108px]">
          {d.workout.rows.map((row) => (
            <div key={row.position}>
              <p className="flex items-baseline gap-2">
                <span className="font-display text-[0.98rem] font-semibold">{breakAfterSlash(row.exercise.name)}</span>
                {row.superset_group ? <Badge variant="ink">{row.superset_group}</Badge> : null}
              </p>
              <p className="font-mono text-[0.82rem] tracking-[0.04em] text-muted">{summarizePrescription(row.prescription, (k, o) => t(k, o) as string)}</p>
              {row.exercise.description ? <p className="mt-1 max-w-[52ch] text-[0.88rem] text-muted leading-[1.6]">{row.exercise.description}</p> : null}
              {row.exercise.media.image_url ? (
                <img src={row.exercise.media.image_url} alt="" className="mt-2 max-w-[280px] rounded border border-line" decoding="async" loading="lazy" />
              ) : null}
              {row.exercise.media.video_url ? (
                <video src={row.exercise.media.video_url} controls preload="none" className="mt-2 max-w-[320px] rounded border border-line bg-ink" />
              ) : null}
              {row.exercise.video_url ? (
                <p className="mt-1"><a href={row.exercise.video_url} target="_blank" rel="noreferrer" className="link-arrow text-[0.85rem]">{t('explore:detail.externalVideo')}</a></p>
              ) : null}
            </div>
          ))}
          {d.workout.rows.length === 0 ? <p className="text-[0.88rem] text-muted">{t('explore:detail.emptyWorkout')}</p> : null}
        </div>
      ) : null}
    </li>
  )
}
