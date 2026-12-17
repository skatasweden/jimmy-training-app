import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { useWorkouts, type WorkoutSummary } from '@/hooks/useWorkouts'
import { useContentName } from '@/hooks/useContentName'
import { SoftCard } from '@/components/soft/SoftCard'
import { LIST_CARD, PRIMARY, SEARCH, START_SMALL } from '@/components/soft/soft'
import { PlusIcon } from '@/features/train/session/icons'
import { BuildTop, Chevron, ROW, Thumb } from '../ui'

/**
 * `/o/:orgId/train/build/workouts` — your workouts (Skapa, 2026-12-17): a white round search, then
 * one white card of rows — cover · name · how many exercises and minutes · chevron.
 */
export function WorkoutsPage() {
  const { t } = useTranslation(['workouts', 'build', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const [q, setQ] = useState('')
  const filtered = !!q.trim()
  const list = useWorkouts(orgId, { q })
  const items = list.data ?? []
  const empty = !!list.data && items.length === 0 && !filtered

  return (
    <div className="mx-auto max-w-[640px]">
      <BuildTop
        back="/train/build"
        title={t('workouts:list.title')}
        action={empty ? null : <Link to={href('/train/build/workouts/new')} className={START_SMALL}><PlusIcon size={16} />{t('build:new')}</Link>}
      />
      {empty ? (
        <SoftCard className="text-center">
          <p className="text-[0.95rem] leading-[1.6] text-muted">{t('workouts:list.empty')}</p>
          <Link to={href('/train/build/workouts/new')} className={`${PRIMARY} mt-4`}>{t('workouts:list.new')}</Link>
        </SoftCard>
      ) : (
        <>
          <label className="block">
            <span className="sr-only">{t('workouts:list.search')}</span>
            <input type="search" className={SEARCH} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('workouts:list.searchPlaceholder')} autoComplete="off" enterKeyHint="search" />
          </label>
          {list.isLoading ? <p className="mt-6 text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
          {list.isError ? <p className="mt-6 text-[0.9rem] text-danger">{apiErrorText(list.error)}</p> : null}
          {list.data && items.length === 0 ? <p className="mt-6 text-[0.95rem] text-muted">{t('workouts:list.emptyFiltered')}</p> : null}
          {items.length > 0 ? (
            <ul className={`${LIST_CARD} mt-4`} data-testid="workout-list">
              {items.map((w) => <WorkoutRow key={w.id} workout={w} to={href(`/train/build/workouts/${w.id}`)} />)}
            </ul>
          ) : null}
        </>
      )}
    </div>
  )
}

function WorkoutRow({ workout, to }: { workout: WorkoutSummary; to: string }) {
  const names = useContentName()
  const { t } = useTranslation('workouts')
  const meta = [t('list.exercises', { count: workout.exercise_count })]
  if (workout.est_duration_min) meta.push(t('list.minutes', { n: workout.est_duration_min }))
  const name = names.workout(workout)
  return (
    <li>
      <Link to={to} className={ROW}>
        <Thumb url={workout.cover_url} name={name} shape="wide" />
        <span className="min-w-0 flex-1">
          <span className="block font-display text-[1.12rem] leading-[1.2] text-ink [overflow-wrap:anywhere]">{name}</span>
          <span className="mt-1 block text-[0.85rem] text-muted">{meta.join(' · ')}</span>
        </span>
        <Chevron />
      </Link>
    </li>
  )
}
