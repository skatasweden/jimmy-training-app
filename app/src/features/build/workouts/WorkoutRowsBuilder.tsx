import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useExerciseImages, type Exercise } from '@/hooks/useExercises'
import { WORKOUT_LIMITS } from '@/hooks/useWorkouts'
import type { FromState } from '@/components/ui/BackLink'
import { prescriptionFromDraft, summarizePrescription, supersetLabels, type RowDraft } from '@/lib/prescription'
import { Input } from '@/components/ui/Input'
import { Sheet } from '@/components/ui/Sheet'
import { SortableRows } from '@/components/ui/SortableRows'
import { SoftCard } from '@/components/soft/SoftCard'
import { PRIMARY, QUIET, QUIET_SMALL, START_SMALL } from '@/components/soft/soft'
import { PlusIcon } from '@/features/train/session/icons'
import { useExerciseName } from '@/hooks/useExerciseName'
import { breakAfterSlash } from '@/lib/text'
import { starterDraft } from '@/lib/workout-rows'
import { ExerciseGallery } from '../exercises/ExerciseGallery'
import { Chevron, SectionHead, Thumb } from '../ui'
import { PrescriptionEditor } from './PrescriptionEditor'

/**
 * The workout's exercises (Skapa, 2026-12-17): one white card of rows — the drag handle, the
 * exercise's picture, its name and what it asks ("3 × 8 · 80 % av 1RM"). A tap on a row opens its
 * sheet: sets, reps, load, rest, the superset letter, move up/down, remove. "Lägg till övningar"
 * opens THE gallery to choose from — tap the pictures, several at once, in the order you want
 * them. Controlled: the editor page owns `drafts` and autosaves them.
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
  /** Per-row error text keyed by draft.key (from validateDraft). */
  errors?: Record<string, string>
  /** Drill-down: the row's sheet links to the exercise's page. */
  exerciseHref?: (exerciseId: string) => string
  /** Router state for the drill-down link so the exercise page can point back here. */
  linkState?: { from: FromState }
}) {
  const exName = useExerciseName()
  const { t } = useTranslation(['workouts', 'build', 'common'])
  const images = useExerciseImages(orgId)
  const [picking, setPicking] = useState(false)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const labels = supersetLabels(drafts.map((d) => d.superset_group))
  const open = openKey ? drafts.find((d) => d.key === openKey) ?? null : null
  const openIndex = open ? drafts.indexOf(open) : -1

  function remove(key: string) {
    setOpenKey(null)
    onChange(drafts.filter((d) => d.key !== key), { structural: true })
  }
  function patch(key: string, d: RowDraft) {
    onChange(drafts.map((x) => (x.key === key ? d : x)))
  }
  function move(key: string, dir: -1 | 1) {
    const i = drafts.findIndex((d) => d.key === key)
    const to = i + dir
    if (i < 0 || to < 0 || to >= drafts.length) return
    const next = [...drafts]
    const [d] = next.splice(i, 1)
    next.splice(to, 0, d!)
    onChange(next, { structural: true })
  }
  // the server takes at most WORKOUT_LIMITS.rowsMax rows
  const room = Math.max(0, WORKOUT_LIMITS.rowsMax - drafts.length)
  const tooMany = t('build:rows.tooMany', { max: WORKOUT_LIMITS.rowsMax })
  function addMany(list: Exercise[]) {
    setPicking(false)
    if (list.length === 0) return
    onChange([...drafts, ...list.slice(0, room).map(starterDraft)], { structural: true })
  }

  const addButton = (
    <span className="flex flex-col items-end gap-1">
      <button type="button" onClick={() => setPicking(true)} disabled={room === 0} title={room === 0 ? tooMany : undefined} className={START_SMALL} data-testid="rows-add"><PlusIcon size={16} />{t('workouts:rows.add')}</button>
      {room === 0 ? <span className="text-[0.82rem] text-muted">{tooMany}</span> : null}
    </span>
  )

  return (
    <section className="space-y-3" aria-labelledby="woRows">
      <SectionHead id="woRows" title={t('workouts:editor.sectionRows')} action={drafts.length > 0 ? addButton : null} />

      {drafts.length === 0 ? (
        <SoftCard className="text-center">
          <p className="text-[0.95rem] leading-[1.6] text-muted">{t('build:rows.empty')}</p>
          <button type="button" onClick={() => setPicking(true)} className={`${PRIMARY} mt-4`}><PlusIcon size={18} />{t('build:rows.pick')}</button>
        </SoftCard>
      ) : (
        <SortableRows
          tone="soft"
          ids={drafts.map((d) => d.key)}
          onReorder={(keys) => onChange(keys.map((k) => drafts.find((d) => d.key === k)!), { structural: true })}
          labels={{ drag: t('workouts:rows.drag'), moveUp: t('workouts:rows.moveUp'), moveDown: t('workouts:rows.moveDown') }}
          testId="workout-rows"
          rowTestId={(i) => `workout-row-${i}`}
          renderItem={(key, i) => {
            const d = drafts.find((x) => x.key === key)
            if (!d) return null
            const err = errors[d.key]
            const name = d.exercise ? exName({ id: d.exercise_id, name: d.exercise.name }) : '—'
            return (
              <button type="button" onClick={() => setOpenKey(d.key)} aria-haspopup="dialog" className="flex min-h-[80px] w-full items-center gap-3 py-3 text-left [touch-action:manipulation] active:opacity-70" data-testid={`row-open-${i}`}>
                <span className="relative">
                  <Thumb url={images.data?.[d.exercise_id]} name={name} />
                  {labels[i] ? <span className="absolute -left-1.5 -top-1.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-ink px-1.5 text-[0.75rem] font-semibold text-paper">{labels[i]}</span> : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block font-display text-[1.08rem] leading-[1.2] [overflow-wrap:anywhere] ${d.exercise?.deleted ? 'text-faint line-through' : 'text-ink'}`}>{breakAfterSlash(name)}</span>
                  <span className="mt-1 block text-[0.88rem] leading-[1.35] text-muted tabular-nums" data-testid={`row-summary-${i}`}>{summarizePrescription(prescriptionFromDraft(d), t)}</span>
                  {err ? <span role="alert" className="mt-1 block text-[0.85rem] text-danger">{err}</span> : null}
                </span>
                <Chevron />
              </button>
            )
          }}
        />
      )}

      {picking ? createPortal(<PickSheet orgId={orgId} room={room} tooMany={tooMany} onClose={() => setPicking(false)} onAdd={addMany} />, document.body) : null}

      {open ? createPortal(
        <Sheet label={exName({ id: open.exercise_id, name: open.exercise?.name ?? '—' })} closeLabel={t('common:actions.close')} onClose={() => setOpenKey(null)}>
          <div className="mt-2 space-y-6" data-testid="row-sheet">
            {exerciseHref && open.exercise && !open.exercise.deleted ? (
              <Link to={exerciseHref(open.exercise_id)} state={linkState} className="inline-flex min-h-[44px] items-center text-[0.9rem] font-medium text-accent underline underline-offset-4">{t('build:rows.openExercise')}</Link>
            ) : null}
            <PrescriptionEditor draft={open} onChange={(nd) => patch(open.key, nd)} error={errors[open.key]} />
            <div>
              <label htmlFor={`row-${open.key}-superset`} className="mb-2 block text-[0.95rem] font-medium text-ink">{t('workouts:rows.superset')}</label>
              <Input id={`row-${open.key}-superset`} maxLength={8} className="w-[120px] font-mono uppercase" value={open.superset_group} onChange={(e) => patch(open.key, { ...open, superset_group: e.target.value.toUpperCase() })} />
              <p className="mt-2 text-[0.85rem] leading-[1.5] text-muted">{t('workouts:rows.supersetHint')}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" className={`${QUIET_SMALL} flex-1`} disabled={openIndex <= 0} onClick={() => move(open.key, -1)}>↑ {t('workouts:rows.moveUp')}</button>
              <button type="button" className={`${QUIET_SMALL} flex-1`} disabled={openIndex >= drafts.length - 1} onClick={() => move(open.key, 1)}>↓ {t('workouts:rows.moveDown')}</button>
            </div>
            <div className="space-y-2">
              <button type="button" className={PRIMARY} onClick={() => setOpenKey(null)}>{t('build:rows.done')}</button>
              <button type="button" className={`${QUIET} w-full text-danger`} onClick={() => remove(open.key)}>{t('workouts:rows.remove')}</button>
            </div>
          </div>
        </Sheet>,
        document.body,
      ) : null}
    </section>
  )
}

/** THE gallery in a sheet: tap pictures to choose them (numbered in the order tapped), then one green "Lägg till N övningar". */
function PickSheet({ orgId, room, tooMany, onClose, onAdd }: { orgId: string; room: number; tooMany: string; onClose: () => void; onAdd: (list: Exercise[]) => void }) {
  const { t } = useTranslation(['build', 'common'])
  const [chosen, setChosen] = useState<Exercise[]>([])
  const toggle = (ex: Exercise) => setChosen((c) => (c.some((x) => x.id === ex.id) ? c.filter((x) => x.id !== ex.id) : [...c, ex]))
  return (
    <Sheet label={t('build:rows.pickTitle')} closeLabel={t('common:actions.close')} onClose={onClose}>
      <div className="mt-3 pb-24" data-testid="pick-sheet">
        <ExerciseGallery orgId={orgId} mode="pick" selected={chosen.map((x) => x.id)} onToggle={toggle} />
      </div>
      <div className="pointer-events-none sticky bottom-0 -mx-5 -mb-[calc(1.5rem+env(safe-area-inset-bottom))] bg-gradient-to-t from-paper via-paper to-transparent px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-6">
        {chosen.length > room ? <p role="alert" className="mb-2 text-center text-[0.88rem] font-medium text-danger">{tooMany}</p> : null}
        <button type="button" disabled={chosen.length === 0 || chosen.length > room} onClick={() => onAdd(chosen)} className={`${PRIMARY} pointer-events-auto shadow-dock`} data-testid="pick-add">
          {chosen.length ? t('build:rows.addN', { count: chosen.length }) : t('build:rows.chooseSome')}
        </button>
      </div>
    </Sheet>
  )
}
