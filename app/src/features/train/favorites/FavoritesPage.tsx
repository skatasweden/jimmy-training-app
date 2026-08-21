import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { useWorkouts, type WorkoutSummary } from '@/hooks/useWorkouts'
import { useMyFavorites } from '@/hooks/useFavorites'
import { useMySessions, useStartSession } from '@/hooks/useSessions'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { FavoriteStar } from './FavoriteStar'
import { CoverImage } from '@/components/media/CoverImage'

/**
 * `/train/favorites` — "Favoritpass": my starred workouts first, then "Alla pass" (the org's other
 * live workouts — the athlete's catalog and the way to discover and star a pass). Every row: name ·
 * mono meta · ★ toggle · ghost athlete "Starta passet" (the slice 7 ad hoc start; a 409
 * session_in_progress lands on the open session). No primary on this screen. Stacked rows, ≥44px.
 */
export function FavoritesPage() {
  const { t } = useTranslation(['favorites', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const favorites = useMyFavorites(orgId)
  const workouts = useWorkouts(orgId)
  const open = useMySessions(orgId, { status: 'in_progress' })
  const openSession = open.data?.[0]
  const favIds = new Set((favorites.data ?? []).map((f) => f.workout_id))
  const favList = (favorites.data ?? []).map((f) => f.workout)
  const rest = (workouts.data ?? []).filter((w) => !favIds.has(w.id))
  const loading = favorites.isLoading || workouts.isLoading
  const failed = favorites.isError || workouts.isError

  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-6">{t('favorites:title')}</h1>
      {openSession ? (
        <p className="mb-6 border-y border-line py-4 text-[0.95rem] text-muted">
          {t('favorites:resume')}{' '}
          <Link to={href(`/train/session/${openSession.id}`)} className="link-arrow inline-flex min-h-[44px] items-center text-ink">{t('favorites:resumeLink')}</Link>
        </p>
      ) : null}
      {loading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {failed ? <p className="text-[0.9rem] text-danger">{apiErrorText(favorites.error ?? workouts.error)}</p> : null}
      {favorites.data && favList.length === 0 ? <EmptyState text={t('favorites:empty')} /> : null}
      {favList.length > 0 ? (
        <ul className="border-t border-line list-none p-0 m-0 animate-fade-up">
          {favList.map((w) => <WorkoutRowItem key={w.id} orgId={orgId} workout={w} testId="favorite-row" />)}
        </ul>
      ) : null}
      {workouts.data && (workouts.data.length === 0 || rest.length > 0) ? (
        <section className="mt-10">
          <p className="eyebrow eyebrow--faint mb-2">{t('favorites:all.title')}</p>
          {workouts.data.length === 0 ? <EmptyState text={t('favorites:all.empty')} /> : null}
          {rest.length > 0 ? (
            <ul className="border-t border-line list-none p-0 m-0">
              {rest.map((w) => <WorkoutRowItem key={w.id} orgId={orgId} workout={w} testId="workout-row" />)}
            </ul>
          ) : null}
        </section>
      ) : null}
    </>
  )
}

function WorkoutRowItem({ orgId, workout: w, testId }: { orgId: string; workout: WorkoutSummary; testId: string }) {
  const { t } = useTranslation(['favorites', 'sessions'])
  const href = useOrgHref()
  const navigate = useNavigate()
  const start = useStartSession(orgId)
  const [error, setError] = useState<string | null>(null)
  const meta = [t('favorites:meta.exercises', { count: w.exercise_count })]
  if (w.est_duration_min) meta.push(t('favorites:meta.minutes', { count: w.est_duration_min }))

  async function onStart() {
    setError(null)
    try {
      const session = await start.mutateAsync({ workout_id: w.id })
      navigate(href(`/train/session/${session.id}`))
    } catch (err) {
      if (err instanceof ApiError && err.code === 'session_in_progress') {
        const openId = (err.body as { session_id?: string } | undefined)?.session_id
        if (openId) { navigate(href(`/train/session/${openId}`)); return }
      }
      const code = err instanceof ApiError ? err.code : 'generic'
      setError(t(`sessions:errors.${['session_in_progress', 'workout_unavailable'].includes(code) ? code : 'generic'}`))
    }
  }

  return (
    <li className="border-b border-line py-4 flex flex-col gap-3" data-testid={testId}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-4">
          <CoverImage variant="thumb" url={w.cover_url} name={w.name} />
          <div className="min-w-0 flex flex-col gap-1">
            <span className="font-display text-[1.25rem] leading-[1.15] text-ink">{w.name}</span>
            <span className="font-mono text-[0.85rem] tracking-[0.02em] text-faint">{meta.join(' · ')}</span>
          </div>
        </div>
        <FavoriteStar orgId={orgId} workoutId={w.id} onError={() => setError(t('sessions:errors.generic'))} />
      </div>
      <Button type="button" variant="ghost" size="athlete" onClick={() => void onStart()} loading={start.isPending}>{t('favorites:start')}</Button>
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
    </li>
  )
}
