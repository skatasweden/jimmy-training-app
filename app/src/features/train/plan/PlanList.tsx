import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiError } from '@/lib/api-client'
import type { Plan, PlanItem } from '@/hooks/useAssignments'
import { plannedIds, useReorderPlan } from '@/hooks/usePlan'
import { itemName } from '@/lib/schedule'
import { Badge } from '@/components/ui/Badge'
import { SortableRows } from '@/components/ui/SortableRows'
import { PlanItemRow } from './PlanItemRow'
import { PlanItemPanel } from './PlanItemPanel'

/**
 * The grouped plan (spec §4.2, C3): Klara (collapsed) · Nästa · Kommande · Valfria. "Ändra" flips
 * the planned part into ONE SortableRows list (drag/↑↓ → POST reorder with the current
 * plan_version; a 409 rolls back and shows the calm sentence). Shared by TrainProgramPage and
 * CoachAthletePlanPage — canEdit gates the panel + reorder, onStart is the owner's session start.
 */
export function PlanList({
  orgId, assignmentId, plan, canEdit, startBlocked, onStart, sessionHref,
}: {
  orgId: string
  assignmentId: string
  plan: Plan
  canEdit: boolean
  startBlocked: boolean
  onStart: (item: PlanItem) => void
  sessionHref: (sessionId: string) => string
}) {
  const { t } = useTranslation(['assignments', 'common'])
  const reorder = useReorderPlan(orgId, assignmentId)
  const [editing, setEditing] = useState(false)
  const [showDone, setShowDone] = useState(false)
  const [openItem, setOpenItem] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const planned = [plan.next, ...plan.upcoming, ...plan.optional].filter((i): i is PlanItem => !!i)
  const byId = new Map(planned.map((i) => [i.id, i]))

  async function onReorder(nextIds: string[]) {
    setError(null)
    try {
      await reorder.mutateAsync({ item_ids: nextIds, plan_version: plan.plan_version })
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'plan_changed' ? t('assignments:queue.changed') : t('assignments:queue.errors.generic'))
    }
  }

  function row(item: PlanItem) {
    return (
      <li key={item.id} className="border-b border-line">
        <button type="button" onClick={() => setOpenItem(openItem === item.id ? null : item.id)} className="w-full py-4 text-left [touch-action:manipulation]" aria-expanded={openItem === item.id}>
          <PlanItemRow item={item} />
        </button>
        {openItem === item.id && canEdit ? (
          <div className="pb-4">
            <PlanItemPanel orgId={orgId} assignmentId={assignmentId} plan={plan} item={item} startBlocked={startBlocked} onStart={onStart} onClose={() => setOpenItem(null)} />
          </div>
        ) : null}
      </li>
    )
  }

  return (
    <div className="space-y-8">
      {plan.finished.length > 0 ? (
        <section>
          <button type="button" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone} className="eyebrow eyebrow--faint min-h-[44px] [touch-action:manipulation]">
            {t('assignments:queue.doneTitle')} ({plan.finished.length}) {showDone ? '▴' : '▾'}
          </button>
          {showDone ? (
            <ul className="border-t border-line list-none p-0 m-0">
              {plan.finished.map((item) => (
                <li key={item.id} className="border-b border-line py-3 opacity-70" data-testid={`finished-${item.id}`}>
                  {item.status === 'done' && item.session_id ? (
                    <Link to={sessionHref(item.session_id)} className="flex items-center gap-2 min-h-[44px]">
                      <span className="text-accent font-mono text-[0.8rem]">✓</span>
                      <span className="text-[0.95rem] text-ink">{itemName(item, t)}</span>
                    </Link>
                  ) : (
                    <p className="flex flex-wrap items-center gap-2 text-[0.9rem] text-muted">
                      {item.status === 'done' ? <span className="text-accent font-mono text-[0.8rem]">✓</span> : <span>{t('assignments:queue.skippedRow')} ·</span>}
                      <span>{itemName(item, t)}</span>
                      {item.skip_note ? <span>· {item.skip_note}</span> : null}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {editing ? (
        <section>
          <div className="flex items-baseline justify-between">
            <p className="eyebrow">{t('assignments:queue.upcoming')}</p>
            <button type="button" onClick={() => setEditing(false)} className="min-h-[44px] text-[0.9rem] text-muted hover:text-ink [touch-action:manipulation]">{t('assignments:queue.editDone')}</button>
          </div>
          <SortableRows
            ids={plannedIds(plan)}
            onReorder={(ids) => void onReorder(ids)}
            labels={{ drag: t('common:actions.drag'), moveUp: t('common:actions.moveUp'), moveDown: t('common:actions.moveDown') }}
            testId="plan-sortable"
            renderItem={(id) => {
              const item = byId.get(id)
              return item ? <PlanItemRow item={item} /> : null
            }}
          />
        </section>
      ) : (
        <>
          {plan.next ? (
            <section>
              <p className="eyebrow mb-2">{t('assignments:queue.next')}</p>
              <ul className="border-t border-line list-none p-0 m-0">{row(plan.next)}</ul>
            </section>
          ) : null}
          {plan.upcoming.length > 0 ? (
            <section>
              <div className="flex items-baseline justify-between">
                <p className="eyebrow mb-2">{t('assignments:queue.upcoming')}</p>
                {canEdit ? <button type="button" onClick={() => setEditing(true)} className="min-h-[44px] text-[0.9rem] text-muted hover:text-ink [touch-action:manipulation]">{t('assignments:queue.edit')}</button> : null}
              </div>
              <ul className="border-t border-line list-none p-0 m-0">{plan.upcoming.map(row)}</ul>
            </section>
          ) : null}
          {plan.optional.length > 0 ? (
            <section>
              <p className="eyebrow mb-2">{t('assignments:queue.optionalTitle')}</p>
              <ul className="border-t border-line list-none p-0 m-0">{plan.optional.map(row)}</ul>
            </section>
          ) : null}
        </>
      )}
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
    </div>
  )
}
