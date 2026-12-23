import { useTranslation } from 'react-i18next'
import type { Plan, PlanItem } from '@/hooks/useAssignments'
import { useAddPlanItem } from '@/hooks/usePlan'
import { useMyFavorites } from '@/hooks/useFavorites'
import { useWorkouts } from '@/hooks/useWorkouts'
import { itemName } from '@/lib/schedule'
import { Sheet } from '@/components/ui/Sheet'
import type { ReactNode } from 'react'
import { CARD, START_SMALL } from '@/components/soft/soft'
import { useContentName } from '@/hooks/useContentName'

/**
 * "Gör ett annat" — a sheet on Idag: Favoriter first, then Kommande i planen, then Alla pass, each
 * a soft card of rows (an empty group is not shown). A row's action is a small tinted "Starta
 * passet" pill (never the full green — that is the NÄSTA card's): ad hoc for workouts — the queue
 * does not move, except for the very workout the plan is waiting for, which starts as that item and
 * counts; the actual item for plan rows — completes out of order. Under a workout's name,
 * the quiet "Lägg in i planen" adds it to the queue instead of starting it.
 *
 * The groups show together, once both lists are in: a Favoriter group arriving after Alla pass
 * would push every row down under a finger already on its way to a "Starta passet" — and start
 * the wrong workout.
 */
export function DoSomethingElseSheet({
  orgId, assignmentId, plan, onStartWorkout, onStartItem, onClose,
}: {
  orgId: string
  assignmentId: string
  plan: Plan
  onStartWorkout: (workoutId: string) => void
  onStartItem: (item: PlanItem) => void
  onClose: () => void
}) {
  const { t } = useTranslation(['assignments', 'sessions', 'common'])
  const names = useContentName()
  const favorites = useMyFavorites(orgId)
  const workouts = useWorkouts(orgId)
  const add = useAddPlanItem(orgId, assignmentId)

  const startPill = (onClick: () => void) => (
    <button type="button" onClick={onClick} className={START_SMALL}>{t('sessions:actions.start')}</button>
  )

  function workoutRow(w: { id: string; name: string }, key: string) {
    const next = plan.next?.workout?.id === w.id ? plan.next : null
    return (
      <li key={key} className="flex min-h-[64px] items-center justify-between gap-3 px-4 py-2">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[1rem] font-medium text-ink">{names.workout(w)}</span>
          <button type="button" onClick={() => void add.mutateAsync({ workout_id: w.id }).then(onClose).catch(() => undefined)} className="-ml-1 min-h-[32px] px-1 text-[0.85rem] text-muted underline decoration-line underline-offset-4 [touch-action:manipulation]">
            {t('assignments:queue.addToPlan')}
          </button>
        </span>
        {startPill(() => (next ? onStartItem(next) : onStartWorkout(w.id)))}
      </li>
    )
  }

  const group = (title: string, rows: ReactNode[]) => rows.length === 0 ? null : (
    <section>
      <h3 className="mb-2 text-[0.95rem] font-semibold text-ink">{title}</h3>
      <ul className={`${CARD} m-0 list-none divide-y divide-line-soft p-0`}>{rows}</ul>
    </section>
  )

  return (
    <Sheet label={t('assignments:queue.somethingElse')} closeLabel={t('sessions:actions.close')} onClose={onClose}>
      {favorites.isLoading || workouts.isLoading ? <p className="py-4 text-[0.95rem] text-muted">{t('common:loading')}</p> : (
      <div className="space-y-6 py-4">
        {group(t('assignments:queue.favorites'), (favorites.data ?? []).map((f) => workoutRow(f.workout, `fav-${f.workout_id}`)))}
        {group(t('assignments:queue.upcomingInPlan'), plan.upcoming.filter((i) => i.workout).map((i) => (
          <li key={i.id} className="flex min-h-[64px] items-center justify-between gap-3 px-4 py-2">
            <span className="min-w-0 flex-1 truncate text-[1rem] font-medium text-ink">{itemName(i, t, names)}</span>
            {startPill(() => onStartItem(i))}
          </li>
        )))}
        {group(t('assignments:queue.allWorkouts'), (workouts.data ?? []).map((w) => workoutRow(w, `all-${w.id}`)))}
      </div>
      )}
    </Sheet>
  )
}
