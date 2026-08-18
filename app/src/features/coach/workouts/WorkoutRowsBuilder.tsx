import { useState, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { Exercise } from '@/hooks/useExercises'
import { newDraft, prescriptionFromDraft, summarizePrescription, supersetLabels, type RowDraft } from '@/lib/prescription'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/Input'
import { ExercisePicker } from './ExercisePicker'
import { PrescriptionEditor } from './PrescriptionEditor'

/**
 * The workout builder rows: an ordered hairline list, one exercise per row with its superset
 * group and prescription. Reorder by dragging the handle (native HTML5 DnD) or with the ↑/↓
 * buttons (keyboard / touch — and what the tests drive). Rows expand inline into the
 * PrescriptionEditor; the collapsed row shows the one-line summary. Controlled: the editor page
 * owns `drafts` and saves them with the meta in ONE primary action.
 */
export function WorkoutRowsBuilder({
  orgId,
  drafts,
  onChange,
  errors = {},
}: {
  orgId: string
  drafts: RowDraft[]
  onChange: (next: RowDraft[]) => void
  /** Per-row error text keyed by draft.key (from validateDraft on save). */
  errors?: Record<string, string>
}) {
  const { t } = useTranslation(['workouts', 'common'])
  const [picking, setPicking] = useState(false)
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const [dragKey, setDragKey] = useState<string | null>(null)
  const [overKey, setOverKey] = useState<string | null>(null)
  const labels = supersetLabels(drafts.map((d) => d.superset_group))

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
  function patch(key: string, d: RowDraft) {
    onChange(drafts.map((x) => (x.key === key ? d : x)))
  }
  function add(ex: Exercise) {
    const d = newDraft(ex)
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
        <p className="eyebrow">{t('workouts:editor.sectionRows')}</p>
        {!picking ? <Button type="button" variant="ghost" onClick={() => setPicking(true)}>{t('workouts:rows.add')}</Button> : null}
      </div>
      {picking ? <ExercisePicker orgId={orgId} onPick={add} onClose={() => setPicking(false)} /> : null}

      {drafts.length === 0 && !picking ? (
        <EmptyState text={t('workouts:rows.empty')} action={<Button type="button" variant="ghost" onClick={() => setPicking(true)}>{t('workouts:rows.add')}</Button>} />
      ) : null}

      {drafts.length > 0 ? (
        <ol className="border-t border-line list-none p-0 m-0" data-testid="workout-rows">
          {drafts.map((d, i) => {
            const expanded = open.has(d.key)
            const err = errors[d.key]
            const summary = summarizePrescription(prescriptionFromDraft(d), t)
            return (
              <li
                key={d.key}
                data-testid={`workout-row-${i}`}
                onDragOver={(e) => onDragOver(e, d.key)}
                onDrop={(e) => onDrop(e, d.key)}
                className={`border-b border-line py-4 transition-colors duration-[250ms] ${overKey === d.key ? 'bg-paper-2' : ''} ${dragKey === d.key ? 'opacity-50' : ''}`}
              >
                <div className="flex flex-col gap-3 md:flex-row md:items-start md:gap-5">
                  {/* handle + order controls */}
                  <div className="flex items-center gap-1 md:flex-col md:items-center md:pt-1">
                    <span
                      draggable
                      onDragStart={(e) => onDragStart(e, d.key)}
                      onDragEnd={onDragEnd}
                      title={t('workouts:rows.drag')}
                      aria-hidden="true"
                      className="cursor-grab active:cursor-grabbing select-none font-mono text-[1rem] leading-none text-faint hover:text-ink px-2 py-2"
                    >
                      ⋮⋮
                    </span>
                    <span className="font-mono text-[0.75rem] tracking-[0.04em] text-faint tabular-nums w-[26px] text-center">{i + 1}</span>
                  </div>

                  {/* main */}
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      {labels[i] ? <Badge variant="ink">{labels[i]}</Badge> : null}
                      <span className={`font-display text-[1.15rem] leading-[1.15] ${d.exercise?.deleted ? 'text-faint line-through' : 'text-ink'}`}>{d.exercise?.name ?? '—'}</span>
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

                  {/* row actions */}
                  <div className="flex flex-wrap items-center gap-2 md:shrink-0">
                    <Button type="button" variant="ghost" onClick={() => toggle(d.key)} aria-expanded={expanded}>{expanded ? t('workouts:rows.collapse') : t('workouts:rows.edit')}</Button>
                    <button type="button" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={t('workouts:rows.moveUp')} className="min-h-[36px] min-w-[36px] rounded border border-line text-ink hover:border-ink disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer [touch-action:manipulation]">↑</button>
                    <button type="button" onClick={() => move(i, i + 1)} disabled={i === drafts.length - 1} aria-label={t('workouts:rows.moveDown')} className="min-h-[36px] min-w-[36px] rounded border border-line text-ink hover:border-ink disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer [touch-action:manipulation]">↓</button>
                    <button type="button" onClick={() => remove(d.key)} aria-label={t('workouts:rows.remove')} className="min-h-[36px] min-w-[36px] rounded border border-line text-muted hover:text-danger hover:border-danger cursor-pointer [touch-action:manipulation]">×</button>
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
