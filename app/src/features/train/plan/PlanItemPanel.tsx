import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '@/lib/api-client'
import type { Assignment, Plan, PlanItem } from '@/hooks/useAssignments'
import { plannedIds, useCompletePlanItem, useMovePlanItem, useRemovePlanItem, useReorderPlan, useSkipPlanItem } from '@/hooks/usePlan'
import { Button } from '@/components/ui/Button'
import { SkipPanel } from './SkipPanel'

/**
 * The inline row panel (spec §4.1 KOMMANDE): Starta nu · Hoppa över (reason chips) · Flytta upp
 * till nästa · Gjort utanför appen · Flytta till annan dag (weekly, native ≥16px date input) ·
 * Ta bort (athlete/coach-added only). Start actions hide under startBlocked; every error is a
 * calm inline sentence. Never a modal.
 */
export function PlanItemPanel({
  orgId, assignmentId, plan, item, startBlocked, onStart, onClose, onChanged,
}: {
  orgId: string
  assignmentId: string
  plan: Plan
  item: PlanItem
  startBlocked: boolean
  onStart: (item: PlanItem) => void
  onClose: () => void
  /** Fired with the fresh Assignment after any successful panel mutation (skip/done/remove/move/reorder) — lets the caller notice e.g. plan completion. */
  onChanged?: (next: Assignment) => void
}) {
  const { t } = useTranslation(['assignments', 'common'])
  const skip = useSkipPlanItem(orgId, assignmentId)
  const done = useCompletePlanItem(orgId, assignmentId)
  const remove = useRemovePlanItem(orgId, assignmentId)
  const move = useMovePlanItem(orgId, assignmentId)
  const reorder = useReorderPlan(orgId, assignmentId)
  const [mode, setMode] = useState<'menu' | 'skip' | 'move'>('menu')
  const [moveDate, setMoveDate] = useState(item.scheduled_date ?? '')
  const [error, setError] = useState<string | null>(null)
  const isNext = plan.next?.id === item.id
  const pending = skip.isPending || done.isPending || remove.isPending || move.isPending || reorder.isPending

  function fail(err: unknown) {
    const code = err instanceof ApiError ? err.code : 'generic'
    const known = ['item_not_planned', 'plan_changed', 'item_not_removable', 'not_active']
    setError(t(`assignments:queue.errors.${known.includes(code) ? code : 'generic'}`))
  }
  async function run(fn: () => Promise<Assignment>) {
    setError(null)
    try {
      const next = await fn()
      onChanged?.(next)
      onClose()
    } catch (err) { fail(err) }
  }

  return (
    <div className="rounded border border-line p-4 space-y-3 animate-fade-up" data-testid="plan-item-panel" aria-busy={pending}>
      {mode === 'skip' ? (
        <SkipPanel pending={skip.isPending} onCancel={() => setMode('menu')} onSkip={(reason) => void run(() => skip.mutateAsync({ itemId: item.id, reason }))} />
      ) : mode === 'move' ? (
        <div className="space-y-3">
          <label className="block">
            <span className="eyebrow eyebrow--faint mb-2 block">{t('assignments:queue.moveDate')}</span>
            <input type="date" value={moveDate} onChange={(e) => setMoveDate(e.target.value)} className="w-full min-h-[44px] rounded border border-line bg-paper px-3 text-[16px] text-ink" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <Button type="button" variant="ghost" size="athlete" onClick={() => setMode('menu')}>{t('common:actions.cancel')}</Button>
            <Button type="button" size="athlete" disabled={!moveDate} loading={move.isPending} onClick={() => void run(() => move.mutateAsync({ itemId: item.id, scheduled_date: moveDate }))}>{t('assignments:queue.moveDateSave')}</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {item.workout && !startBlocked ? (
            <Button type="button" variant="ghost" size="athlete" onClick={() => onStart(item)}>{t('assignments:queue.startNow')}</Button>
          ) : null}
          <Button type="button" variant="ghost" size="athlete" onClick={() => setMode('skip')}>{t('assignments:queue.skip')}</Button>
          {/* sequence only: weekly "next" is date-driven (positions are a tiebreak), so a
              position reorder would 200 and visibly change nothing — weekly moves via moveDate */}
          {!isNext && plan.mode === 'sequence' ? (
            <Button type="button" variant="ghost" size="athlete" loading={reorder.isPending} onClick={() => void run(() => reorder.mutateAsync({ item_ids: [item.id, ...plannedIds(plan).filter((id) => id !== item.id)], plan_version: plan.plan_version }))}>
              {t('assignments:queue.moveToNext')}
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="athlete" loading={done.isPending} onClick={() => void run(() => done.mutateAsync({ itemId: item.id }))}>{t('assignments:queue.doneOutside')}</Button>
          {plan.mode === 'weekly' ? (
            <Button type="button" variant="ghost" size="athlete" onClick={() => setMode('move')}>{t('assignments:queue.moveDate')}</Button>
          ) : null}
          {item.source !== 'program' ? (
            <Button type="button" variant="danger" size="athlete" loading={remove.isPending} onClick={() => void run(() => remove.mutateAsync({ itemId: item.id }))}>{t('assignments:queue.removeItem')}</Button>
          ) : null}
          <button type="button" onClick={onClose} className="block min-h-[44px] w-full text-center text-[0.9rem] text-muted hover:text-ink [touch-action:manipulation]">{t('common:actions.cancel')}</button>
        </div>
      )}
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
    </div>
  )
}
