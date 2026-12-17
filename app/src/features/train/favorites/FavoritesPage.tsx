import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { useWorkouts, type WorkoutSummary } from '@/hooks/useWorkouts'
import { useMyFavorites } from '@/hooks/useFavorites'
import { useMySessions, useStartSession } from '@/hooks/useSessions'
import { useStartFlow } from '@/features/train/session/useStartFlow'
import { Input } from '@/components/ui/Input'
import { CARD, START_SMALL } from '@/components/soft/soft'
import { EmptyState } from '@/components/ui/EmptyState'
import { FavoriteStar } from './FavoriteStar'
import { CoverImage } from '@/components/media/CoverImage'
import { useContentName } from '@/hooks/useContentName'

const VIEWS = ['favorites', 'all'] as const
type View = (typeof VIEWS)[number]

/**
 * `/train/favorites` — "Favoritpass" (redesigned 2026-12-17, Erik: "man borde bara se sina favoriter
 * och en sökbar"): a search on top, then **Favoriter · Alla pass** as the soft tab row of the Program
 * page, then the workouts as soft cards — cover, name, meta, ★, and a green-tint **Starta** pill (the
 * slice 7 ad hoc start; a 409 session_in_progress lands on the open session). The search narrows the
 * chosen tab by name; nothing is fetched for it (the lists are the space's own workouts).
 */
export function FavoritesPage() {
  const { t } = useTranslation(['favorites', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const names = useContentName()
  const favorites = useMyFavorites(orgId)
  const workouts = useWorkouts(orgId)
  const open = useMySessions(orgId, { status: 'in_progress' })
  const openSession = open.data?.[0]
  const [view, setView] = useState<View>('favorites')
  const [q, setQ] = useState('')
  const favList = (favorites.data ?? []).map((f) => f.workout)
  const allList = workouts.data ?? []
  const needle = q.trim().toLocaleLowerCase()
  const list = (view === 'favorites' ? favList : allList).filter((w) => !needle || names.workout(w).toLocaleLowerCase().includes(needle))
  const loading = favorites.isLoading || workouts.isLoading
  const failed = favorites.isError || workouts.isError
  const ready = view === 'favorites' ? !!favorites.data : !!workouts.data
  const empty = needle ? t('favorites:searchEmpty', { q: q.trim() }) : view === 'favorites' ? t('favorites:empty') : t('favorites:all.empty')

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
        <span className="sr-only">{t('favorites:search')}</span>
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('favorites:searchPlaceholder')} autoComplete="off" className="min-h-[48px] !rounded-full !bg-surface !px-5 shadow-card !border-transparent" data-testid="favorites-search" />
      </label>
      <div role="tablist" aria-label={t('favorites:views.label')} className="mt-3 grid grid-cols-2 gap-1 rounded-full bg-paper-2 p-1" data-testid="favorites-views">
        {VIEWS.map((v) => (
          <button
            key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}
            className={`min-h-[44px] min-w-0 truncate rounded-full px-2 text-[0.92rem] font-semibold transition-colors duration-150 [touch-action:manipulation] ${view === v ? 'bg-surface text-ink shadow-card' : 'text-muted active:text-ink'}`}
          >
            {t(`favorites:views.${v}`)}{v === 'favorites' && favorites.data ? ` (${favList.length})` : ''}
          </button>
        ))}
      </div>
      <div className="mt-5">
        {loading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
        {failed ? <p className="text-[0.9rem] text-danger">{apiErrorText(favorites.error ?? workouts.error)}</p> : null}
        {ready && list.length === 0 ? <EmptyState text={empty} /> : null}
        {list.length > 0 ? (
          <ul className="m-0 list-none space-y-3 p-0 animate-fade-up" data-testid={view === 'favorites' ? 'favorites-list' : 'workouts-list'}>
            {list.map((w) => <WorkoutRowItem key={w.id} orgId={orgId} workout={w} testId={view === 'favorites' ? 'favorite-row' : 'workout-row'} />)}
          </ul>
        ) : null}
      </div>
    </>
  )
}

function WorkoutRowItem({ orgId, workout: w, testId }: { orgId: string; workout: WorkoutSummary; testId: string }) {
  const names = useContentName()
  const { t } = useTranslation(['favorites', 'sessions'])
  const start = useStartSession(orgId)
  const flow = useStartFlow(orgId)
  const [error, setError] = useState<string | null>(null)
  const meta = [t('favorites:meta.exercises', { count: w.exercise_count })]
  if (w.est_duration_min) meta.push(t('favorites:meta.minutes', { count: w.est_duration_min }))

  async function onStart() {
    setError(null)
    await flow.begin(() => start.mutateAsync({ workout_id: w.id }), (err) => {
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
