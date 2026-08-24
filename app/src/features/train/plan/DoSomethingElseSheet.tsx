import { useTranslation } from 'react-i18next'
import type { Plan, PlanItem } from '@/hooks/useAssignments'
import { useAddPlanItem } from '@/hooks/usePlan'
import { useMyFavorites } from '@/hooks/useFavorites'
import { useWorkouts } from '@/hooks/useWorkouts'
import { itemName } from '@/lib/schedule'
import { Sheet } from '@/components/ui/Sheet'
import { Button } from '@/components/ui/Button'

/**
 * "Gör ett annat ▸" (spec §4.1) — the ONE overlay on Idag: Favoriter first, then Kommande i
 * planen, then Alla pass. Row emphasis = Starta (ghost, deliberately — one green per screen, and
 * the screen's one green is the NÄSTA card's Starta passet; ad hoc for workouts — the queue does
 * not move; the actual item for plan rows — completes out of order). Quiet secondary = Lägg in i
 * planen (adds to the queue instead of starting).
 */
export function DoSomethingElseSheet({
  orgId, assignmentId, plan, startBlocked, onStartWorkout, onStartItem, onClose,
}: {
  orgId: string
  assignmentId: string
  plan: Plan
  startBlocked: boolean
  onStartWorkout: (workoutId: string) => void
  onStartItem: (item: PlanItem) => void
  onClose: () => void
}) {
  const { t } = useTranslation(['assignments', 'sessions', 'common'])
  const favorites = useMyFavorites(orgId)
  const workouts = useWorkouts(orgId)
  const add = useAddPlanItem(orgId, assignmentId)

  function workoutRow(w: { id: string; name: string }, key: string) {
    return (
      <li key={key} className="flex min-h-[56px] items-center justify-between gap-3 border-b border-line py-2">
        <span className="min-w-0 truncate text-[0.95rem] text-ink">{w.name}</span>
        <span className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={() => void add.mutateAsync({ workout_id: w.id }).then(onClose).catch(() => undefined)} className="min-h-[44px] px-2 text-[0.85rem] text-muted hover:text-ink [touch-action:manipulation]">
            {t('assignments:queue.addToPlan')}
          </button>
          {!startBlocked ? <Button type="button" variant="ghost" onClick={() => onStartWorkout(w.id)}>{t('sessions:actions.start')}</Button> : null}
        </span>
      </li>
    )
  }

  return (
    <Sheet label={t('assignments:queue.somethingElse')} closeLabel={t('sessions:actions.close')} onClose={onClose}>
      <div className="space-y-6 py-4">
        <section>
          <p className="eyebrow eyebrow--faint mb-1">{t('assignments:queue.favorites')}</p>
          <ul className="list-none p-0 m-0">{(favorites.data ?? []).map((f) => workoutRow(f.workout, `fav-${f.workout_id}`))}</ul>
        </section>
        <section>
          <p className="eyebrow eyebrow--faint mb-1">{t('assignments:queue.upcomingInPlan')}</p>
          <ul className="list-none p-0 m-0">
            {plan.upcoming.filter((i) => i.workout).map((i) => (
              <li key={i.id} className="flex min-h-[56px] items-center justify-between gap-3 border-b border-line py-2">
                <span className="min-w-0 truncate text-[0.95rem] text-ink">{itemName(i, t)}</span>
                {!startBlocked ? <Button type="button" variant="ghost" onClick={() => onStartItem(i)}>{t('sessions:actions.start')}</Button> : null}
              </li>
            ))}
          </ul>
        </section>
        <section>
          <p className="eyebrow eyebrow--faint mb-1">{t('assignments:queue.allWorkouts')}</p>
          <ul className="list-none p-0 m-0">{(workouts.data ?? []).map((w) => workoutRow(w, `all-${w.id}`))}</ul>
        </section>
      </div>
    </Sheet>
  )
}
