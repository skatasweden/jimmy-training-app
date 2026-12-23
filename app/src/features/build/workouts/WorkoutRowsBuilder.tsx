import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useExerciseImages, type Exercise } from '@/hooks/useExercises'
import type { FromState } from '@/components/ui/BackLink'
import type { WorkoutBlocks } from '@/hooks/useWorkouts'
import { newDraft as blankDraft, prescriptionFromDraft, summarizePrescription, supersetLabels, type RowDraft } from '@/lib/prescription'
import { START_REST, canMove, finalRow, freeLetter, inPlayOrder, joinRows, moveRow, playedRests, removeRow, reorderRows, splitRows, supersetWords } from '@/lib/superset'
import { rowBlocks } from '@/lib/wod'
import { Sheet } from '@/components/ui/Sheet'
import { SortableRows } from '@/components/ui/SortableRows'
import { SoftCard } from '@/components/soft/SoftCard'
import { PRIMARY, QUIET, QUIET_SMALL, START_SMALL } from '@/components/soft/soft'
import { ClockIcon, PlusIcon } from '@/features/train/session/icons'
import { useExerciseName } from '@/hooks/useExerciseName'
import { breakAfterSlash } from '@/lib/text'
import { ExerciseGallery } from '../exercises/ExerciseGallery'
import { Chevron, SectionHead, Thumb } from '../ui'
import { PrescriptionEditor, type RowRest } from './PrescriptionEditor'

const NO_BLOCKS: WorkoutBlocks = {}

/**
 * The workout's exercises (Skapa, 2026-12-17): one white card of rows — the drag handle, the
 * exercise's picture, its name and what it asks ("3 × 8 · 80 % av 1RM"). A tap on a row opens its
 * sheet: sets, reps, load, rest, move up/down, remove. "Lägg till övningar" opens THE gallery to
 * choose from — tap the pictures, several at once, in the order you want them. Controlled: the
 * editor page owns `drafts` and autosaves them.
 *
 * Between two rows stands one button: "Kör ihop med nästa övning" makes them a superset, "Dela upp"
 * takes it apart. Nobody types a letter. In a superset the list says what comes between the
 * exercises and after the round (lib/superset.ts), as the session will play it.
 */
export function WorkoutRowsBuilder({
  orgId,
  drafts: given,
  blocks = NO_BLOCKS,
  onChange,
  errors = {},
  exerciseHref,
  linkState,
}: {
  orgId: string
  drafts: RowDraft[]
  /** The clocks of the workout's blocks, by letter: a block with one has no rests of its own. */
  blocks?: WorkoutBlocks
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
  const drafts = inPlayOrder(given)
  const open = openKey ? drafts.find((d) => d.key === openKey) ?? null : null

  const rows = drafts.map((d) => ({ key: d.key, superset_group: d.superset_group, prescription: prescriptionFromDraft(d) }))
  const played = playedRests(rows, blocks)
  const labels = supersetLabels(drafts.map((d) => d.superset_group))
  const final = finalRow(rows, blocks)
  const blockOf = new Map(rowBlocks(rows, blocks, { supersets: true }).flatMap((b) => b.rows.map((r) => [r.key, b] as const)))
  /** Everything the list and the sheet say about a row's place: its rest, and the words after it in a superset. */
  function placeOf(i: number): { rest: RowRest; then: string | null; joined: boolean } {
    const block = blockOf.get(drafts[i].key)!
    const at = block.rows.indexOf(rows[i])
    const superset = !block.format && block.rows.length > 1
    const words = superset ? supersetWords(block.rows, t, { last: block.rows.includes(final!) }) : null
    const last = at === block.rows.length - 1
    return {
      rest: {
        place: block.format ? 'clock' : !superset ? 'set' : last ? 'round' : 'between', played: played[i], final: final === rows[i],
        everyRound: block.rows.every((r) => r.prescription.sets.length <= rows[i].prescription.sets.length),
      },
      then: words ? (last ? words.after : words.lines[at].then) : null,
      joined: !last && block.rows[at + 1] === rows[i + 1],
    }
  }

  const structural = (next: RowDraft[]) => onChange(next, { structural: true })
  function remove(key: string) {
    setOpenKey(null)
    structural(removeRow(drafts, key, blocks))
  }
  function patch(key: string, d: RowDraft) {
    onChange(drafts.map((x) => (x.key === key ? d : x)))
  }
  /** A block of one: its card with the clocks shows up under "Klocka". */
  function clockAround(key: string) {
    setOpenKey(null)
    onChange(drafts.map((d) => (d.key === key ? { ...d, superset_group: freeLetter(drafts, blocks) } : d)))
    setTimeout(() => document.getElementById('woClock')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }))
  }
  function addMany(list: Exercise[]) {
    setPicking(false)
    if (list.length === 0) return
    structural([...drafts, ...list.map(newDraft)])
  }

  const addButton = <button type="button" onClick={() => setPicking(true)} className={START_SMALL} data-testid="rows-add"><PlusIcon size={16} />{t('workouts:rows.add')}</button>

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
          onReorder={(keys, moved) => structural(reorderRows(drafts, keys, moved, blocks))}
          labels={{ drag: t('workouts:rows.drag'), moveUp: t('workouts:rows.moveUp'), moveDown: t('workouts:rows.moveDown') }}
          testId="workout-rows"
          rowTestId={(i) => `workout-row-${i}`}
          renderItem={(key, i) => {
            const d = drafts.find((x) => x.key === key)
            if (!d) return null
            const err = errors[d.key]
            const name = d.exercise ? exName({ id: d.exercise_id, name: d.exercise.name }) : '—'
            const { rest, then, joined } = placeOf(i)
            return (
              <>
                <button type="button" onClick={() => setOpenKey(d.key)} aria-haspopup="dialog" className="flex min-h-[80px] w-full items-center gap-3 py-3 text-left [touch-action:manipulation] active:opacity-70" data-testid={`row-open-${i}`}>
                  <span className="relative">
                    <Thumb url={images.data?.[d.exercise_id]} name={name} />
                    {labels[i] ? <span className="absolute -left-1.5 -top-1.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-ink px-1.5 text-[0.75rem] font-semibold text-paper">{labels[i]}</span> : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block font-display text-[1.08rem] leading-[1.2] [overflow-wrap:anywhere] ${d.exercise?.deleted ? 'text-faint line-through' : 'text-ink'}`}>{breakAfterSlash(name)}</span>
                    <span className="mt-1 block text-[0.88rem] leading-[1.35] text-muted tabular-nums" data-testid={`row-summary-${i}`}>{summarizePrescription(rows[i].prescription, t, rest.place === 'set' ? rest.played : [])}</span>
                    {err ? <span role="alert" className="mt-1 block text-[0.85rem] text-danger">{err}</span> : null}
                  </span>
                  <Chevron />
                </button>
                {then || i < drafts.length - 1 ? (
                  <div className="flex min-h-[44px] flex-wrap items-center gap-x-4 pb-1">
                    {then ? <span className="text-[0.88rem] leading-[1.4] tabular-nums text-ink" data-testid={`row-then-${i}`}>{then}</span> : null}
                    {i < drafts.length - 1 ? (
                      <button type="button" onClick={() => structural(joined ? splitRows(drafts, i, blocks) : joinRows(drafts, i, blocks))} className="inline-flex min-h-[44px] items-center gap-1.5 text-left text-[0.88rem] font-medium text-accent active:opacity-60 [touch-action:manipulation]" data-testid={`row-join-${i}`}>
                        <JoinIcon apart={joined} />{t(joined ? 'workouts:rows.split' : 'workouts:rows.join')}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </>
            )
          }}
        />
      )}

      {picking ? createPortal(<PickSheet orgId={orgId} onClose={() => setPicking(false)} onAdd={addMany} />, document.body) : null}

      {open ? createPortal(
        <Sheet label={exName({ id: open.exercise_id, name: open.exercise?.name ?? '—' })} closeLabel={t('common:actions.close')} onClose={() => setOpenKey(null)}>
          <div className="mt-2 space-y-6" data-testid="row-sheet">
            {exerciseHref && open.exercise && !open.exercise.deleted ? (
              <Link to={exerciseHref(open.exercise_id)} state={linkState} className="inline-flex min-h-[44px] items-center text-[0.9rem] font-medium text-accent underline underline-offset-4">{t('build:rows.openExercise')}</Link>
            ) : null}
            <PrescriptionEditor draft={open} onChange={(nd) => patch(open.key, nd)} rest={placeOf(drafts.indexOf(open)).rest} />
            <div className="flex gap-2">
              <button type="button" className={`${QUIET_SMALL} flex-1`} disabled={!canMove(drafts, open.key, -1)} onClick={() => structural(moveRow(drafts, open.key, -1))}>↑ {t('workouts:rows.moveUp')}</button>
              <button type="button" className={`${QUIET_SMALL} flex-1`} disabled={!canMove(drafts, open.key, 1)} onClick={() => structural(moveRow(drafts, open.key, 1))}>↓ {t('workouts:rows.moveDown')}</button>
            </div>
            {drafts.length > 1 && !open.superset_group.trim() ? <button type="button" className={`${QUIET_SMALL} w-full`} onClick={() => clockAround(open.key)}><ClockIcon size={16} />{t('workouts:rows.clock')}</button> : null}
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

/** Two rows held together; `apart` = the hold is taken away. */
function JoinIcon({ apart }: { apart: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d={apart ? 'M5 4h14M5 20h14M9 12h6' : 'M5 4h14M5 20h14M12 8v8'} />
    </svg>
  )
}

/**
 * A new row with numbers in it, so it is a working row the moment it lands (2026-12-17 — a row
 * chosen from the gallery is not opened, so an empty one would only say what is missing):
 * 3 × 10 reps, 3 × 30 s or 3 × 400 m, 60 s rest. Everything stays editable in the row's sheet.
 */
function newDraft(ex: Exercise): RowDraft {
  const d = blankDraft(ex)
  const value = d.target_kind === 'time_s' ? '30' : d.target_kind === 'distance_m' ? '400' : d.target_kind === 'reps_range' ? '8' : '10'
  const max = d.target_kind === 'reps_range' ? '12' : ''
  return { ...d, rest_s: START_REST, sets: d.sets.map((s) => ({ ...s, value, max })) }
}

/** THE gallery in a sheet: tap pictures to choose them (numbered in the order tapped), then one green "Lägg till N övningar". */
function PickSheet({ orgId, onClose, onAdd }: { orgId: string; onClose: () => void; onAdd: (list: Exercise[]) => void }) {
  const { t } = useTranslation(['build', 'common'])
  const [chosen, setChosen] = useState<Exercise[]>([])
  const toggle = (ex: Exercise) => setChosen((c) => (c.some((x) => x.id === ex.id) ? c.filter((x) => x.id !== ex.id) : [...c, ex]))
  return (
    <Sheet label={t('build:rows.pickTitle')} closeLabel={t('common:actions.close')} onClose={onClose}>
      <div className="mt-3 pb-24" data-testid="pick-sheet">
        <ExerciseGallery orgId={orgId} mode="pick" selected={chosen.map((x) => x.id)} onToggle={toggle} />
      </div>
      <div className="pointer-events-none sticky bottom-0 -mx-5 -mb-[calc(1.5rem+env(safe-area-inset-bottom))] bg-gradient-to-t from-paper via-paper to-transparent px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-6">
        <button type="button" disabled={chosen.length === 0} onClick={() => onAdd(chosen)} className={`${PRIMARY} pointer-events-auto shadow-dock`} data-testid="pick-add">
          {chosen.length ? t('build:rows.addN', { count: chosen.length }) : t('build:rows.chooseSome')}
        </button>
      </div>
    </Sheet>
  )
}
