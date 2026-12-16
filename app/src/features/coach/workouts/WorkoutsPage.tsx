import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { tagName, useWorkouts, type WorkoutSummary } from '@/hooks/useWorkouts'
import { Badge } from '@/components/ui/Badge'
import { buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { Row, Rows } from '@/components/ui/Rows'
import { CoverImage } from '@/components/media/CoverImage'
import { useContentName } from '@/hooks/useContentName'

/**
 * The workout list (coach): search over the org's live workouts, hairline rows (name · N övningar ·
 * duration · tags), "Nytt pass" as the one primary action.
 */
export function WorkoutsPage() {
  const { t } = useTranslation(['workouts', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const [q, setQ] = useState('')
  const filtered = !!q.trim()
  const list = useWorkouts(orgId, { q })
  const items = list.data ?? []
  const showHeaderAction = !(list.data && items.length === 0 && !filtered)

  return (
    <>
      <PageHeader
        title={t('workouts:list.title')}
        eyebrow={list.data ? t('workouts:list.count', { count: items.length }) : undefined}
        actions={showHeaderAction ? <Link to={href('/coach/workouts/new')} className={buttonClass({ variant: 'primary' })}>{t('workouts:list.new')}</Link> : null}
      />

      <div className="mb-8 flex flex-wrap items-center gap-4">
        <label className="block w-full max-w-[420px]">
          <span className="sr-only">{t('workouts:list.search')}</span>
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('workouts:list.searchPlaceholder')} autoComplete="off" />
        </label>
        {filtered ? <button type="button" onClick={() => setQ('')} className="link-arrow cursor-pointer">{t('workouts:list.clearFilters')}</button> : null}
      </div>

      {list.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
      {list.isError ? <p className="text-[0.85rem] text-danger">{apiErrorText(list.error)}</p> : null}
      {list.data && items.length === 0 ? (
        <EmptyState
          text={filtered ? t('workouts:list.emptyFiltered') : t('workouts:list.empty')}
          action={filtered ? null : <Link to={href('/coach/workouts/new')} className={buttonClass({ variant: 'primary' })}>{t('workouts:list.new')}</Link>}
        />
      ) : null}
      {items.length > 0 ? (
        <Rows className="animate-fade-up">
          {items.map((w) => (
            <WorkoutRow key={w.id} workout={w} to={href(`/coach/workouts/${w.id}`)} />
          ))}
        </Rows>
      ) : null}
    </>
  )
}

function WorkoutRow({ workout, to }: { workout: WorkoutSummary; to: string }) {
  const names = useContentName()
  const { t } = useTranslation('workouts')
  const meta = [t('list.exercises', { count: workout.exercise_count })]
  if (workout.est_duration_min) meta.push(t('list.minutes', { n: workout.est_duration_min }))
  return (
    <Row>
      <div className="flex min-w-0 items-center gap-4">
        <CoverImage variant="thumb" url={workout.cover_url} name={names.workout(workout)} />
        <div className="min-w-0 flex flex-col gap-1">
          <Link to={to} className="font-display text-[1.2rem] leading-[1.15] text-ink hover:text-accent transition-colors duration-[250ms]">
            {names.workout(workout)}
          </Link>
          <div className="font-mono text-[0.85rem] tracking-[0.02em] text-faint">{meta.join(' · ')}</div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {workout.tags.map((tag) => <Badge key={tag} variant="faint">{tagName(tag, (k, o) => t(`workouts:${k}`, o) as string)}</Badge>)}
        <Link to={to} className={buttonClass({ variant: 'ghost' })}>{t('list.open')}</Link>
      </div>
    </Row>
  )
}
