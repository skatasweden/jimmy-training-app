import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { breakAfterSlash } from '@/lib/text'
import { Badge } from '@/components/ui/Badge'
import { CoverImage } from '@/components/media/CoverImage'
import { Avatar } from '@/components/social/Avatar'
import { RatingLine } from '@/components/rating/Stars'
import { ProgramReviews } from '@/components/rating/ProgramReviews'
import { summarizePrescription } from '@/lib/prescription'
import { weekdayKey } from '@/lib/schedule'
import { playedRests } from '@/lib/superset'
import { rowBlocks } from '@/lib/wod'
import { useVariant } from '@/lib/variant'
import { BlockView } from '@/components/workout/BlockView'
import { programMeta } from '@/hooks/usePrograms'
import type { ExploreDay, ExploreProgram, ExploreRow } from '@/hooks/useExplore'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useContentName } from '@/hooks/useContentName'
import { useOwnText } from '@/hooks/useOwnText'

/**
 * Everything in one program, read-only — "Visa innehåll" (spec 2026-11-27 §5.3). ONE view for a
 * public program (`/utforska/:id`) and for one of your own (`/o/:orgId/train/programs/:id`): the
 * back link, the cover, who made it, the name, the rating (a link down to the reviews), the
 * description, the follow action, every day (a workout opens to its exercises), then the reviews of
 * the public program behind it (`reviewsProgramId`; none for a private program you built).
 */
export function ProgramContent({
  program: p, back, actions, reviewsProgramId, badge,
}: {
  program: ExploreProgram
  back: { to: string; label: string }
  actions: ReactNode
  reviewsProgramId: string | null
  badge?: string
}) {
  const names = useContentName()
  const { t } = useTranslation(['explore', 'programs'])
  return (
    <>
      <div className="mt-2">
        <Link to={back.to} className="link-arrow text-[0.85rem]">{back.label}</Link>
      </div>
      <CoverImage url={p.cover_url} name={names.program(p)} variant="hero" className="mt-4" />
      <div className="mt-5 flex items-center gap-3">
        <Avatar name={p.creator.name} url={p.creator.avatar_url} size={36} />
        <span className="min-w-0 flex-1 truncate text-[0.95rem] font-semibold text-ink">{p.creator.name}</span>
        {badge ? <Badge variant="faint">{badge}</Badge> : null}
      </div>
      <h1 className="mt-3 font-display text-[clamp(1.9rem,1.5rem+2vw,2.4rem)] font-semibold leading-[1.1] text-ink">{names.program(p)}</h1>
      <p className="mt-1 text-[0.9rem] text-muted">{programMeta(p, (k, o) => t(`programs:${k}`, o) as string)}</p>
      {reviewsProgramId ? (
        <a href="#recensioner" className="mt-2 inline-flex min-h-[32px] items-center" data-testid="rating-link">
          <RatingLine rating={p.rating} />
        </a>
      ) : null}
      {p.description ? <p className="mt-4 max-w-[52ch] whitespace-pre-line text-[0.95rem] leading-[1.65] text-ink">{names.description(p.description, p.translations)}</p> : null}
      <div className="mt-5 mb-8">{actions}</div>
      <h2 className="sr-only">{t('explore:detail.days')}</h2>
      <ol className="border-t border-line">
        {p.days.map((d, i) => <DayRow key={i} day={d} index={i} />)}
      </ol>
      {reviewsProgramId ? <div className="mt-8"><ProgramReviews programId={reviewsProgramId} /></div> : <div className="pb-10" />}
    </>
  )
}

/** How an exercise is done: its description, its picture or clip, a link to a film elsewhere. */
function RowMedia({ row }: { row: ExploreRow }) {
  const own = useOwnText()
  const { t } = useTranslation('explore')
  return (
    <>
      {row.exercise.description ? <p className="mt-1 max-w-[52ch] text-[0.88rem] text-muted leading-[1.6]">{own.description(row.exercise.description, row.exercise.translations)}</p> : null}
      {row.exercise.media.image_url && !row.exercise.media.video_url ? (
        <img src={row.exercise.media.image_url} alt="" className="mt-2 w-full max-w-[280px] rounded border border-line" decoding="async" loading="lazy" />
      ) : null}
      {row.exercise.media.video_url ? (
        // A whole program lists many exercises: here the clip waits for a tap instead of playing by itself.
        <video src={row.exercise.media.video_url} poster={row.exercise.media.image_url ?? undefined} controls playsInline preload="none" className="mt-2 w-full max-w-[320px] rounded border border-line bg-ink" />
      ) : null}
      {row.exercise.video_url ? (
        <p className="mt-1"><a href={row.exercise.video_url} target="_blank" rel="noreferrer" className="link-arrow text-[0.85rem]">{t('explore:detail.externalVideo')}</a></p>
      ) : null}
    </>
  )
}

function dayGutter(d: ExploreDay, index: number, t: (k: string, o?: Record<string, unknown>) => string): string {
  if (d.sequence_index !== null) return t('explore:detail.dayN', { n: d.sequence_index })
  if (d.week_number !== null && d.weekday !== null) return `${t('explore:detail.weekN', { n: d.week_number })} · ${t(`assignments:${weekdayKey(d.weekday)}`)}`
  return t('explore:detail.dayN', { n: index + 1 })
}

function DayRow({ day: d, index }: { day: ExploreDay; index: number }) {
  const names = useContentName()
  const exName = useExerciseName()
  const own = useOwnText()
  const { t } = useTranslation(['explore', 'programs', 'workouts', 'assignments', 'common'])
  const variant = useVariant()
  const [open, setOpen] = useState(false)
  const name = (d.workout ? names.workout(d.workout) : null) ?? names.day(d) ?? t('explore:detail.rest')
  const rows = d.workout?.rows ?? []
  const rests = playedRests(rows, d.workout?.blocks)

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
          {rowBlocks(rows, d.workout.blocks, { supersets: true }).map(({ format, rows: [row, ...others] }, i, all) => format || others.length > 0 ? (
            <BlockView key={row.position} format={format} rows={[row, ...others]} variant={variant} last={i === all.length - 1} under={(r) => <RowMedia row={r} />} />
          ) : (
            <div key={row.position}>
              <p className="font-display text-[0.98rem] font-semibold">{breakAfterSlash(exName(row.exercise))}</p>
              <p className="font-mono text-[0.82rem] tracking-[0.04em] text-muted">{summarizePrescription(row.prescription, (k, o) => t(k, o) as string, rests[rows.indexOf(row)])}</p>
              {row.prescription.notes ? <p className="mt-1 max-w-[52ch] whitespace-pre-line text-[0.92rem] leading-[1.5] text-ink">{own.text(row.prescription.notes, row.prescription.notes_translations)}</p> : null}
              <RowMedia row={row} />
            </div>
          ))}
          {d.workout.rows.length === 0 ? <p className="text-[0.88rem] text-muted">{t('explore:detail.emptyWorkout')}</p> : null}
        </div>
      ) : null}
    </li>
  )
}
