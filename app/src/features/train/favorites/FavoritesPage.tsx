import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { useWorkouts, type WorkoutSummary } from '@/hooks/useWorkouts'
import { programMeta } from '@/hooks/usePrograms'
import { useMyAssignments } from '@/hooks/useAssignments'
import { useFavoritePrograms, useMyFavorites, type FavoriteProgram } from '@/hooks/useFavorites'
import { useMySessions, useStartSession, type StartSessionInput } from '@/hooks/useSessions'
import { useStartFlow } from '@/features/train/session/useStartFlow'
import { CARD, SEARCH, START_SMALL } from '@/components/soft/soft'
import { EmptyState } from '@/components/ui/EmptyState'
import { FavoriteStar, ProgramStar } from './FavoriteStar'
import { CoverImage } from '@/components/media/CoverImage'
import { useContentName } from '@/hooks/useContentName'

const VIEWS = ['favorites', 'programs', 'all'] as const
type View = (typeof VIEWS)[number]

/**
 * `/train/favorites` — "Favoriter" (redesigned 2026-12-17, Erik: "man borde bara se sina favoriter
 * och en sökbar"): a search on top, then **Favoritpass · Favoritprogram · Alla pass** (2026-12-23) as
 * the soft tab row of the Program page, then soft cards. A workout: cover, name, meta, ★, and a
 * green-tint **Starta** pill — an ad hoc start, except for the workout the plan is waiting for, which
 * starts as the plan's item so the plan moves on; a 409 session_in_progress lands on the open session.
 * A program: cover, name, meta, ★; tapping it opens its page, where you follow it. The search narrows
 * the chosen tab by name; nothing is fetched for it.
 */
export function FavoritesPage() {
  const { t } = useTranslation(['favorites', 'explore', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const names = useContentName()
  const favorites = useMyFavorites(orgId)
  const programs = useFavoritePrograms(orgId)
  const workouts = useWorkouts(orgId)
  const mine = useMyAssignments(orgId)
  const open = useMySessions(orgId, { status: 'in_progress' })
  const openSession = open.data?.[0]
  const [view, setView] = useState<View>('favorites')
  const [q, setQ] = useState('')
  const needle = q.trim().toLocaleLowerCase()
  const hit = (name: string) => !needle || name.toLocaleLowerCase().includes(needle)
  const workoutList = (view === 'favorites' ? (favorites.data ?? []).map((f) => f.workout) : view === 'all' ? workouts.data ?? [] : []).filter((w) => hit(names.workout(w)))
  const programList = (view === 'programs' ? programs.data ?? [] : []).filter((f) => hit(names.program(f.program)))
  const source = view === 'favorites' ? favorites : view === 'programs' ? programs : workouts
  const empty = view === 'programs'
    ? needle ? t('explore:list.noMatch') : t('favorites:programsEmpty')
    : needle ? t('favorites:searchEmpty', { q: q.trim() }) : view === 'favorites' ? t('favorites:empty') : t('favorites:all.empty')
  const active = mine.data?.find((a) => a.status === 'active')
  const next = active?.plan?.next
  const startOf = (workoutId: string): StartSessionInput => (active && next?.workout?.id === workoutId ? { assignment_id: active.id, plan_item_id: next.id } : { workout_id: workoutId })

  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-5">{t('favorites:title')}</h1>
      {openSession ? (
        <div className={`${CARD} mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-4`}>
          <p className="text-[0.95rem] text-ink">{t('favorites:resume')}</p>
          <Link to={href(`/train/session/${openSession.id}`)} className={START_SMALL}>{t('favorites:resumeLink')}</Link>
        </div>
      ) : null}
      <label className="block">
        <span className="sr-only">{view === 'programs' ? t('explore:list.search') : t('favorites:search')}</span>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={view === 'programs' ? t('explore:list.searchPlaceholder') : t('favorites:searchPlaceholder')} autoComplete="off" className={SEARCH} data-testid="favorites-search" />
      </label>
      <div role="tablist" aria-label={t('favorites:views.label')} className="mt-3 flex gap-1 rounded-full bg-paper-2 p-1" data-testid="favorites-views">
        {VIEWS.map((v) => (
          <button
            key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}
            className={`min-h-[44px] min-w-0 flex-auto truncate rounded-full px-1 text-[0.82rem] font-semibold min-[375px]:text-[0.92rem] transition-colors duration-150 [touch-action:manipulation] ${view === v ? 'bg-surface text-ink shadow-card' : 'text-muted active:text-ink'}`}
          >
            {t(`favorites:views.${v}`)}
          </button>
        ))}
      </div>
      <div className="mt-5">
        {source.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
        {source.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(source.error)}</p> : null}
        {source.data && workoutList.length === 0 && programList.length === 0 ? <EmptyState text={empty} /> : null}
        {workoutList.length > 0 ? (
          <ul className="m-0 list-none space-y-3 p-0 animate-fade-up" data-testid={view === 'favorites' ? 'favorites-list' : 'workouts-list'}>
            {workoutList.map((w) => <WorkoutRowItem key={w.id} orgId={orgId} workout={w} start={startOf(w.id)} testId={view === 'favorites' ? 'favorite-row' : 'workout-row'} />)}
          </ul>
        ) : null}
        {programList.length > 0 ? (
          <ul className="m-0 list-none space-y-3 p-0 animate-fade-up" data-testid="favorite-programs-list">
            {programList.map((f) => <ProgramRowItem key={f.program_id} orgId={orgId} favorite={f} />)}
          </ul>
        ) : null}
      </div>
    </>
  )
}

function WorkoutRowItem({ orgId, workout: w, start: input, testId }: { orgId: string; workout: WorkoutSummary; start: StartSessionInput; testId: string }) {
  const names = useContentName()
  const { t } = useTranslation(['favorites', 'sessions'])
  const start = useStartSession(orgId)
  const flow = useStartFlow(orgId)
  const [error, setError] = useState<string | null>(null)
  const meta = [t('favorites:meta.exercises', { count: w.exercise_count })]
  if (w.est_duration_min) meta.push(t('favorites:meta.minutes', { count: w.est_duration_min }))

  async function onStart() {
    setError(null)
    await flow.begin(() => start.mutateAsync(input), (err) => {
      const code = err instanceof ApiError ? err.code : 'generic'
      setError(t(`sessions:errors.${['session_in_progress', 'workout_unavailable'].includes(code) ? code : 'generic'}`))
    })
  }

  return (
    <li className={`${CARD} flex flex-col gap-3 p-4`} data-testid={testId}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-4">
          <CoverImage variant="thumb" url={w.cover_url} name={names.workout(w)} />
          <div className="min-w-0 flex flex-col gap-1">
            <span className="font-display text-[1.2rem] leading-[1.15] text-ink">{names.workout(w)}</span>
            <span className="text-[0.85rem] text-muted">{meta.join(' · ')}</span>
          </div>
        </div>
        <FavoriteStar orgId={orgId} workoutId={w.id} onError={() => setError(t('sessions:errors.generic'))} />
      </div>
      <button type="button" className={`${START_SMALL} w-full`} onClick={() => void onStart()} disabled={flow.busy}>{t('favorites:start')}</button>
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
      {flow.sheet}
    </li>
  )
}

/** A saved program: your own opens in your space, somebody else's on its public page. Nothing starts from here. */
function ProgramRowItem({ orgId, favorite: { own, program: p } }: { orgId: string; favorite: FavoriteProgram }) {
  const names = useContentName()
  const { t } = useTranslation('programs')
  const href = useOrgHref()
  return (
    <li className={`${CARD} flex items-start justify-between gap-3 p-4`} data-testid="favorite-program-row">
      <Link to={own ? href(`/train/programs/${p.id}`) : `/utforska/${p.id}`} className="flex min-h-[48px] min-w-0 flex-1 items-center gap-4">
        <CoverImage variant="thumb" url={p.cover_url} name={names.program(p)} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="font-display text-[1.2rem] leading-[1.15] text-ink">{names.program(p)}</span>
          <span className="text-[0.85rem] text-muted">{programMeta(p, (k, o) => t(k, o) as string)}</span>
        </span>
      </Link>
      <ProgramStar orgId={orgId} programId={p.id} />
    </li>
  )
}
