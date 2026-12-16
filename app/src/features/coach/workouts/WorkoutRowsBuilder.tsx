import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { Exercise } from '@/hooks/useExercises'
import type { FromState } from '@/components/ui/BackLink'
import { newDraft, prescriptionFromDraft, summarizePrescription, supersetLabels, type RowDraft } from '@/lib/prescription'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/Input'
import { SortableRows } from '@/components/ui/SortableRows'
import { ExercisePicker } from './ExercisePicker'
import { PrescriptionEditor } from './PrescriptionEditor'
import { useExerciseName } from '@/hooks/useExerciseName'

/**
 * The workout builder rows: an ordered hairline list, one exercise per row with its superset
 * group and prescription. Reorder via SortableRows (drag handle: touch/mouse/keyboard; ↑/↓
 * buttons are the explicit path the tests drive). Rows expand inline into the
 * PrescriptionEditor; the collapsed row shows the one-line summary. Controlled: the editor page
 * owns `drafts` and saves them with the meta in ONE primary action.
 */
export function WorkoutRowsBuilder({
  orgId,
  drafts,
  onChange,
  errors = {},
  exerciseHref,
  linkState,
}: {
  orgId: string
  drafts: RowDraft[]
  onChange: (next: RowDraft[], opts?: { structural?: boolean }) => void
  /** Per-row error text keyed by draft.key (from validateDraft on save). */
  errors?: Record<string, string>
  /** Drill-down (spec 2026-08-28 D2): the exercise name links to its editor when this is set. */
  exerciseHref?: (exerciseId: string) => string
  /** Router state for the drill-down link so the exercise editor can point back here. */
  linkState?: { from: FromState }
}) {
  const exName = useExerciseName()
  const { t } = useTranslation(['workouts', 'common'])
  const [picking, setPicking] = useState(false)
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const labels = supersetLabels(drafts.map((d) => d.superset_group))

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
  function patch(key: string, d: RowDraft) {
    onChange(drafts.map((x) => (x.key === key ? d : x)))
  }
  function add(ex: Exercise) {
    const d = newDraft(ex)
    onChange([...drafts, d], { structural: true })
    setOpen((s) => new Set(s).add(d.key))
    setPicking(false)
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="eyebrow">{t('workouts:editor.sectionRows')}</p>
        {!picking ? <Button type="button" variant="ghost" onClick={() => setPicking(true)}>{t('workouts:rows.add')}</Button> : null}
      </div>
      {picking ? <ExercisePicker orgId={orgId} onPick={add} onClose={() => setPicking(false)} /> : null}

      {drafts.length === 0 && !picking ? (
        <EmptyState text={t('workouts:rows.empty')} action={<Button type="button" variant="ghost" onClick={() => setPicking(true)}>{t('workouts:rows.add')}</Button>} />
      ) : null}

      {drafts.length > 0 ? (
        <SortableRows
          ids={drafts.map((d) => d.key)}
          onReorder={(keys) => onChange(keys.map((k) => drafts.find((d) => d.key === k)!), { structural: true })}
          labels={{ drag: t('workouts:rows.drag'), moveUp: t('workouts:rows.moveUp'), moveDown: t('workouts:rows.moveDown') }}
          testId="workout-rows"
          rowTestId={(i) => `workout-row-${i}`}
          renderItem={(key, i) => {
            const d = drafts.find((x) => x.key === key)
            if (!d) return null
            const expanded = open.has(d.key)
            const err = errors[d.key]
            const summary = summarizePrescription(prescriptionFromDraft(d), t)
            return (
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:gap-5">
                <span className="font-mono text-[0.75rem] tracking-[0.04em] text-faint tabular-nums w-[26px] md:pt-2 text-center">{i + 1}</span>

                {/* main */}
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {labels[i] ? <Badge variant="ink">{labels[i]}</Badge> : null}
                    {exerciseHref && d.exercise && !d.exercise.deleted ? (
                      <Link
                        to={exerciseHref(d.exercise_id)}
                        state={linkState}
                        className="font-display text-[1.15rem] leading-[1.15] text-ink underline-offset-4 decoration-line hover:underline"
                      >
                        {exName({ id: d.exercise_id, name: d.exercise.name })}
                      </Link>
                    ) : (
                      <span className={`font-display text-[1.15rem] leading-[1.15] ${d.exercise?.deleted ? 'text-faint line-through' : 'text-ink'}`}>{d.exercise ? exName({ id: d.exercise_id, name: d.exercise.name }) : '—'}</span>
                    )}
                    {d.exercise?.deleted ? <Badge variant="faint">{t('workouts:rows.deletedExercise')}</Badge> : null}
                  </div>
                  {!expanded ? <p className="font-mono text-[0.85rem] tracking-[0.02em] text-muted" data-testid={`row-summary-${i}`}>{summary}</p> : null}
                  {!expanded && err ? <p role="alert" className="text-[0.85rem] text-danger">{err}</p> : null}
                  {expanded ? (
                    <div className="space-y-4">
                      <div className="max-w-[240px]">
                        <label htmlFor={`row-${d.key}-superset`} className="eyebrow eyebrow--faint mb-2 block">{t('workouts:rows.superset')}</label>
                        <Input id={`row-${d.key}-superset`} maxLength={8} className="font-mono uppercase w-[120px]" value={d.superset_group} onChange={(e) => patch(d.key, { ...d, superset_group: e.target.value.toUpperCase() })} />
                        <p className="mt-2 text-[0.85rem] text-muted">{t('workouts:rows.supersetHint')}</p>
                      </div>
                      <PrescriptionEditor draft={d} onChange={(nd) => patch(d.key, nd)} error={err} />
                    </div>
                  ) : null}
                </div>

                {/* row actions (↑/↓ live in SortableRows' row chrome) */}
                <div className="flex flex-wrap items-center gap-2 md:shrink-0">
                  <Button type="button" variant="ghost" onClick={() => toggle(d.key)} aria-expanded={expanded}>{expanded ? t('workouts:rows.collapse') : t('workouts:rows.edit')}</Button>
                  <button type="button" onClick={() => remove(d.key)} aria-label={t('workouts:rows.remove')} className="min-h-[36px] min-w-[36px] rounded border border-line text-muted hover:text-danger hover:border-danger cursor-pointer [touch-action:manipulation]">×</button>
                </div>
              </div>
            )
          }}
        />
      ) : null}
    </section>
  )
}
