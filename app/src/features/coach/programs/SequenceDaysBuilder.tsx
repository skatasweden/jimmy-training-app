import { useState, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkoutSummary } from '@/hooks/useWorkouts'
import { dayTitle, newRestDraft, newWorkoutDraft, type DayDraft } from '@/lib/program-days'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { DayFields } from './DayFields'
import { WorkoutPicker } from './WorkoutPicker'

/**
 * The sequence-mode editor: an ordered hairline list ("Dag 1, Dag 2 …"), one day per row — a
 * workout from the library or a rest marker — with label / notes / valfritt inline. Reorder by
 * dragging the handle (native HTML5 DnD) or with the ↑/↓ buttons (keyboard / touch — and what
 * the tests drive). Controlled: the editor page owns `drafts` and saves them with the meta in
 * ONE primary action. Positions are never stored client-side — array order IS the sequence.
 */
export function SequenceDaysBuilder({
  orgId,
  drafts,
  onChange,
  errors = {},
}: {
  orgId: string
  drafts: DayDraft[]
  onChange: (next: DayDraft[]) => void
  /** Per-day error text keyed by draft.key (from validateDayDraft on save). */
  errors?: Record<string, string>
}) {
  const { t } = useTranslation(['programs', 'common'])
  const [picking, setPicking] = useState(false)
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const [dragKey, setDragKey] = useState<string | null>(null)
  const [overKey, setOverKey] = useState<string | null>(null)

  function toggle(key: string) {
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })
  }
  function move(from: number, to: number) {
    if (to < 0 || to >= drafts.length || from === to) return
    const next = [...drafts]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    onChange(next)
  }
  function remove(key: string) {
    onChange(drafts.filter((d) => d.key !== key))
  }
  function patch(key: string, d: DayDraft) {
    onChange(drafts.map((x) => (x.key === key ? d : x)))
  }
  function addWorkout(w: WorkoutSummary) {
    onChange([...drafts, newWorkoutDraft(w)])
    setPicking(false)
  }
  function addRest() {
    const d = newRestDraft(t('programs:days.rest'))
    onChange([...drafts, d])
    setOpen((s) => new Set(s).add(d.key))
    setPicking(false)
  }

  // ── native drag-and-drop on the handle ────────────────────────────────────────────────────
  function onDragStart(e: DragEvent, key: string) {
    setDragKey(key)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', key)
  }
  function onDragOver(e: DragEvent, key: string) {
    if (!dragKey || dragKey === key) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (overKey !== key) setOverKey(key)
  }
  function onDrop(e: DragEvent, key: string) {
    e.preventDefault()
    const from = drafts.findIndex((d) => d.key === dragKey)
    const to = drafts.findIndex((d) => d.key === key)
    setDragKey(null)
    setOverKey(null)
    if (from >= 0 && to >= 0) move(from, to)
  }
  function onDragEnd() {
    setDragKey(null)
    setOverKey(null)
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="eyebrow">{t('programs:editor.sectionDays')}</p>
        {!picking ? <Button type="button" variant="ghost" onClick={() => setPicking(true)}>{t('programs:days.add')}</Button> : null}
      </div>
      {picking ? <WorkoutPicker orgId={orgId} onPick={addWorkout} onRest={addRest} onClose={() => setPicking(false)} /> : null}

      {drafts.length === 0 && !picking ? (
        <EmptyState text={t('programs:days.empty')} action={<Button type="button" variant="ghost" onClick={() => setPicking(true)}>{t('programs:days.add')}</Button>} />
      ) : null}

      {drafts.length > 0 ? (
        <ol className="border-t border-line list-none p-0 m-0" data-testid="program-days">
          {drafts.map((d, i) => {
            const expanded = open.has(d.key)
            const err = errors[d.key]
            const title = dayTitle(d, t('programs:days.rest'))
            const meta: string[] = []
            if (d.workout && d.label.trim()) meta.push(d.workout.name)
            if (d.workout) {
              meta.push(t('programs:days.exercises', { count: d.workout.exercise_count }))
              if (d.workout.est_duration_min) meta.push(t('programs:days.minutes', { n: d.workout.est_duration_min }))
            }
            return (
              <li
                key={d.key}
                data-testid={`program-day-${i}`}
                onDragOver={(e) => onDragOver(e, d.key)}
                onDrop={(e) => onDrop(e, d.key)}
                className={`border-b border-line py-4 transition-colors duration-[250ms] ${overKey === d.key ? 'bg-paper-2' : ''} ${dragKey === d.key ? 'opacity-50' : ''}`}
              >
                <div className="flex flex-col gap-3 md:flex-row md:items-start md:gap-5">
                  {/* handle + order */}
                  <div className="flex items-center gap-1 md:flex-col md:items-center md:pt-1">
                    <span
                      draggable
                      onDragStart={(e) => onDragStart(e, d.key)}
                      onDragEnd={onDragEnd}
                      title={t('programs:days.drag')}
                      aria-hidden="true"
                      className="cursor-grab active:cursor-grabbing select-none font-mono text-[1rem] leading-none text-faint hover:text-ink px-2 py-2"
                    >
                      ⋮⋮
                    </span>
                    <span className="font-mono text-[0.72rem] uppercase tracking-[0.08em] text-faint tabular-nums whitespace-nowrap md:w-[54px] text-center">{t('programs:days.dayN', { n: i + 1 })}</span>
                  </div>

                  {/* main */}
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className={`font-display text-[1.15rem] leading-[1.15] ${d.workout?.deleted ? 'text-faint line-through' : 'text-ink'}`} data-testid={`day-title-${i}`}>{title}</span>
                      {!d.workout ? <Badge variant="faint">{t('programs:days.restBadge')}</Badge> : null}
                      {d.is_optional ? <Badge variant="ink">{t('programs:days.optionalBadge')}</Badge> : null}
                      {d.workout?.deleted ? <Badge variant="faint">{t('programs:days.deletedWorkout')}</Badge> : null}
                    </div>
                    {!expanded && meta.length > 0 ? <p className="font-mono text-[0.85rem] tracking-[0.02em] text-muted">{meta.join(' · ')}</p> : null}
                    {!expanded && d.notes.trim() ? <p className="text-[0.9rem] text-muted leading-[1.55]">{d.notes}</p> : null}
                    {!expanded && err ? <p role="alert" className="text-[0.85rem] text-danger">{err}</p> : null}
                    {expanded ? <div className="max-w-[560px]"><DayFields draft={d} onChange={(nd) => patch(d.key, nd)} error={err} /></div> : null}
                  </div>

                  {/* row actions */}
                  <div className="flex flex-wrap items-center gap-2 md:shrink-0">
                    <Button type="button" variant="ghost" onClick={() => toggle(d.key)} aria-expanded={expanded}>{expanded ? t('programs:days.collapse') : t('programs:days.edit')}</Button>
                    <button type="button" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={t('programs:days.moveUp')} className="min-h-[36px] min-w-[36px] rounded border border-line text-ink hover:border-ink disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer [touch-action:manipulation]">↑</button>
                    <button type="button" onClick={() => move(i, i + 1)} disabled={i === drafts.length - 1} aria-label={t('programs:days.moveDown')} className="min-h-[36px] min-w-[36px] rounded border border-line text-ink hover:border-ink disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer [touch-action:manipulation]">↓</button>
                    <button type="button" onClick={() => remove(d.key)} aria-label={t('programs:days.remove')} className="min-h-[36px] min-w-[36px] rounded border border-line text-muted hover:text-danger hover:border-danger cursor-pointer [touch-action:manipulation]">×</button>
                  </div>
                </div>
              </li>
            )
          })}
        </ol>
      ) : null}
    </section>
  )
}
