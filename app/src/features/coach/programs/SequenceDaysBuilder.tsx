import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { WorkoutSummary } from '@/hooks/useWorkouts'
import type { FromState } from '@/components/ui/BackLink'
import { dayTitle, newRestDraft, newWorkoutDraft, type DayDraft } from '@/lib/program-days'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { SortableRows } from '@/components/ui/SortableRows'
import { DayFields } from './DayFields'
import { WorkoutPicker } from './WorkoutPicker'
import { useContentName } from '@/hooks/useContentName'

/**
 * The sequence-mode editor: an ordered hairline list ("Dag 1, Dag 2 …"), one day per row — a
 * workout from the library or a rest marker — with label / notes / valfritt inline. Reorder via
 * SortableRows (drag handle: touch/mouse/keyboard; ↑/↓ buttons are the explicit path the tests
 * drive). Controlled: the editor page owns `drafts` and saves them with the meta in ONE primary
 * action. Positions are never stored client-side — array order IS the sequence.
 */
export function SequenceDaysBuilder({
  orgId,
  drafts,
  onChange,
  errors = {},
  workoutHref,
  linkState,
}: {
  orgId: string
  drafts: DayDraft[]
  onChange: (next: DayDraft[], opts?: { structural?: boolean }) => void
  /** Per-day error text keyed by draft.key (from validateDayDraft on save). */
  errors?: Record<string, string>
  /** Drill-down (spec 2026-08-28 D2): the day title links to the workout editor when this is set. */
  workoutHref?: (workoutId: string) => string
  /** Router state for the drill-down link so the workout editor can point back here. */
  linkState?: { from: FromState }
}) {
  const names = useContentName()
  const { t } = useTranslation(['programs', 'common'])
  const [picking, setPicking] = useState(false)
  const [open, setOpen] = useState<Set<string>>(() => new Set())

  function toggle(key: string) {
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })
  }
  function remove(key: string) {
    onChange(drafts.filter((d) => d.key !== key), { structural: true })
  }
  function patch(key: string, d: DayDraft) {
    onChange(drafts.map((x) => (x.key === key ? d : x)))
  }
  function addWorkout(w: WorkoutSummary) {
    onChange([...drafts, newWorkoutDraft(w)], { structural: true })
    setPicking(false)
  }
  function addRest() {
    const d = newRestDraft(t('programs:days.rest'))
    onChange([...drafts, d], { structural: true })
    setOpen((s) => new Set(s).add(d.key))
    setPicking(false)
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
        <SortableRows
          ids={drafts.map((d) => d.key)}
          onReorder={(keys) => onChange(keys.map((k) => drafts.find((d) => d.key === k)!), { structural: true })}
          labels={{ drag: t('programs:days.drag'), moveUp: t('programs:days.moveUp'), moveDown: t('programs:days.moveDown') }}
          testId="program-days"
          rowTestId={(i) => `program-day-${i}`}
          renderItem={(key, i) => {
            const d = drafts.find((x) => x.key === key)
            if (!d) return null
            const expanded = open.has(d.key)
            const err = errors[d.key]
            const title = dayTitle(d, t('programs:days.rest'))
            const meta: string[] = []
            if (d.workout && d.label.trim()) meta.push(names.workout(d.workout))
            if (d.workout) {
              meta.push(t('programs:days.exercises', { count: d.workout.exercise_count }))
              if (d.workout.est_duration_min) meta.push(t('programs:days.minutes', { n: d.workout.est_duration_min }))
            }
            return (
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:gap-5">
                <span className="font-mono text-[0.72rem] uppercase tracking-[0.08em] text-faint tabular-nums whitespace-nowrap md:w-[54px] md:pt-2 text-center">{t('programs:days.dayN', { n: i + 1 })}</span>

                {/* main */}
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {workoutHref && d.workout && !d.workout.deleted ? (
                      <Link
                        to={workoutHref(d.workout.id)}
                        state={linkState}
                        className="font-display text-[1.15rem] leading-[1.15] text-ink underline-offset-4 decoration-line hover:underline"
                        data-testid={`day-title-${i}`}
                      >
                        {title}
                      </Link>
                    ) : (
                      <span className={`font-display text-[1.15rem] leading-[1.15] ${d.workout?.deleted ? 'text-faint line-through' : 'text-ink'}`} data-testid={`day-title-${i}`}>{title}</span>
                    )}
                    {!d.workout ? <Badge variant="faint">{t('programs:days.restBadge')}</Badge> : null}
                    {d.is_optional ? <Badge variant="ink">{t('programs:days.optionalBadge')}</Badge> : null}
                    {d.workout?.deleted ? <Badge variant="faint">{t('programs:days.deletedWorkout')}</Badge> : null}
                  </div>
                  {!expanded && meta.length > 0 ? <p className="font-mono text-[0.85rem] tracking-[0.02em] text-muted">{meta.join(' · ')}</p> : null}
                  {!expanded && d.notes.trim() ? <p className="text-[0.9rem] text-muted leading-[1.55]">{d.notes}</p> : null}
                  {!expanded && err ? <p role="alert" className="text-[0.85rem] text-danger">{err}</p> : null}
                  {expanded ? <div className="max-w-[560px]"><DayFields draft={d} onChange={(nd) => patch(d.key, nd)} error={err} /></div> : null}
                </div>

                {/* row actions (↑/↓ live in SortableRows' row chrome) */}
                <div className="flex flex-wrap items-center gap-2 md:shrink-0">
                  <Button type="button" variant="ghost" onClick={() => toggle(d.key)} aria-expanded={expanded}>{expanded ? t('programs:days.collapse') : t('programs:days.edit')}</Button>
                  <button type="button" onClick={() => remove(d.key)} aria-label={t('programs:days.remove')} className="min-h-[36px] min-w-[36px] rounded border border-line text-muted hover:text-danger hover:border-danger cursor-pointer [touch-action:manipulation]">×</button>
                </div>
              </div>
            )
          }}
        />
      ) : null}
    </section>
  )
}
