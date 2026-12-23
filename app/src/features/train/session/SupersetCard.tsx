import { useTranslation } from 'react-i18next'
import type { CoachStep, SetLog, SnapshotRow } from '@/hooks/useSessions'
import { useExerciseImages, useExerciseMediaUrls } from '@/hooks/useExercises'
import { comingText, loggedText, nameReps } from '@/lib/coach'
import { supersetWords } from '@/lib/superset'
import { breakAfterSlash } from '@/lib/text'
import { useVariant } from '@/lib/variant'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useOwnText } from '@/hooks/useOwnText'
import { NavIcon } from '@/components/shell/icons'
import { roundAsk } from './ask'
import { ASK, CardHead, NAME, SESSION_CARD } from './CardHead'
import { ExerciseClip } from './Clip'
import { goInHand, roundsOf } from './coach/flow'
import type { SetSlot } from './SetFields'
import { RestRow, type Rests } from './RestRow'
import { ROWS, SetRow } from './SetRow'

/** A set of the superset: every one has its step in the script. */
type Slot = SetSlot & { step: CoachStep }
const isDone = (s: SetSlot) => !!s.log && s.log.outcome !== 'skipped'

/**
 * An ordinary superset or circuit (exercises that share a letter, without a clock around them) as ONE
 * card, always open: the films, how many rounds, and one row per round with the rest after it (RestRow).
 * Tapping a row opens the round alone (SetModule): everything done in one go is saved with one tap. A
 * rest between two exercises, or a set with a clock of its own, splits a round into several rows.
 *
 * Two exercises stand side by side; more of them are lines. Tapping one shows its film in the large,
 * with everything about it. Order, rounds and rests are the script's (coach/flow.ts reads them).
 */
export function SupersetCard({ cardRef, orgId, rows, slots, breaks, logs, last, clockStep, onOpen, onFilm, onMenu }: {
  cardRef?: (el: HTMLLIElement | null) => void
  orgId: string
  /** The exercises, in order. */
  rows: SnapshotRow[]
  /** Every set of the superset in performing order, added rounds included. */
  slots: Slot[]
  /** The rests under the rows. */
  breaks: Rests
  logs: SetLog[]
  /** Nothing comes after it in the workout: its last round has no rest. */
  last: boolean
  clockStep: string | null
  onOpen: (key: string) => void
  onFilm: (row: SnapshotRow) => void
  onMenu: () => void
}) {
  const exName = useExerciseName()
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  const variant = useVariant()
  const steps = slots.map((s) => s.step)
  const total = steps.length > 0 ? roundsOf(steps, steps[0]) : 0
  const rounds = Array.from({ length: total }, (_, i) => slots.filter((s) => s.step.round === i + 1))
  const answered = rounds.filter((r) => r.every((s) => s.log)).length
  const skipped = slots.length > 0 && slots.every((s) => s.log?.outcome === 'skipped')
  const complete = answered === total && slots.some(isDone)

  /** What is done in one go, the same rows whatever is logged: the page does not change shape. */
  const goes = [...new Map(steps.map((st) => goInHand(steps, st, () => true)).map((go) => [go[0], go])).values()].map((go) => go.map((st) => slots[steps.indexOf(st)]))
  const rowOf = (s: Slot) => rows.find((r) => r.position === s.position)!
  const words = (s: Slot) => (isDone(s) ? nameReps(loggedText(s.log!, t, i18n.language), s.log!.reps, t) : '') || comingText(rowOf(s), s.step, logs, variant, t)

  const plan = supersetWords(rows, t as never, { variant, last })
  const between = plan.lines.slice(0, -1).map((l) => l.then)
  const direct = between.every((b) => b === t('workouts:superset.direct'))
  /** "Gör dem direkt efter varandra · utan vila mellan varven": a rest is not said here but stands under the row it comes after, where it is started. */
  const how = [direct ? t('sessions:view.straight') : null, goes.some((go) => breaks.after(go.at(-1)!.step)) ? null : plan.after].filter(Boolean).join(' · ')

  return (
    <li ref={cardRef} className={SESSION_CARD} data-testid="superset-card" data-complete={complete}>
      <CardHead
        title={t(rows.length > 2 ? 'sessions:view.circuit' : 'workouts:superset.title')} done={complete} onMenu={onMenu}
        count={skipped ? null : t('sessions:coach.roundsProgress', { done: answered, total })}
      />
      {rows.length === 2 ? <Pair orgId={orgId} rows={rows as [SnapshotRow, SnapshotRow]} onFilm={onFilm} /> : <Lines orgId={orgId} rows={rows} then={direct ? undefined : between} onFilm={onFilm} />}
      <div className="px-5 pt-4" data-testid="card-ask">
        <p className={ASK}>{t('workouts:wod.rounds', { count: total })}</p>
        {how ? <p className="mt-1 text-[0.95rem] leading-[1.4] tabular-nums text-muted first-letter:uppercase">{how}</p> : null}
      </div>
      <ol className={ROWS}>
        {goes.map((go, i) => {
          const all = go.every((s) => s.log)
          const shown = all && go.some(isDone) ? go.filter(isDone) : go
          return (
            <li key={go[0].key}>
              <SetRow
                testId="round-row" label={t('sessions:view.roundN', { n: go[0].step.round })} repeats={go[0].step.round === goes[i - 1]?.[0].step.round} onOpen={() => onOpen((go.find((s) => !s.log) ?? go[0]).key)}
                state={all ? (go.some(isDone) ? 'done' : 'skipped') : go.some((s) => s.key === clockStep) ? 'running' : 'open'}
                // a name stands in the row where the numbers alone would not say which exercise they are
                parts={shown.map((s) => ({ key: s.key, name: go.length === 1 || shown.length < go.length ? breakAfterSlash(exName(rowOf(s).exercise)) : undefined, text: words(s) }))}
              />
              <RestRow step={go.at(-1)!.step} rests={breaks} />
            </li>
          )
        })}
      </ol>
    </li>
  )
}

/** The name of an exercise, what it asks for, and what the maker wrote about it. */
function About({ row, large = false }: { row: SnapshotRow; large?: boolean }) {
  const exName = useExerciseName()
  const own = useOwnText()
  const { t } = useTranslation(['sessions', 'workouts'])
  const variant = useVariant()
  return (
    <>
      <span className={`block ${NAME} font-display font-semibold leading-[1.2] text-ink ${large ? 'text-[1.2rem]' : 'text-[1.12rem]'}`}>{breakAfterSlash(exName(row.exercise))}</span>
      <span className="mt-0.5 block text-[0.95rem] leading-[1.35] tabular-nums text-muted">{roundAsk(row, t, variant)}</span>
      {row.swapped_from ? <span className="mt-0.5 block text-[0.88rem] leading-[1.35] text-muted" data-testid="swapped-from">{t('sessions:player.swappedFrom', { name: exName(row.swapped_from) })}</span> : null}
      {row.prescription.notes ? <span className="mt-1 block whitespace-pre-line text-[0.88rem] leading-[1.45] text-muted">{own.text(row.prescription.notes, row.prescription.notes_translations)}</span> : null}
    </>
  )
}

/** Two exercises side by side, each with its film. Neither has one: two lines. */
function Pair({ orgId, rows, onFilm }: { orgId: string; rows: [SnapshotRow, SnapshotRow]; onFilm: (row: SnapshotRow) => void }) {
  const a = useExerciseMediaUrls(orgId, rows[0].exercise_id).data
  const b = useExerciseMediaUrls(orgId, rows[1].exercise_id).data
  if (![a, b].some((m) => m?.video || m?.image)) return <Lines orgId={orgId} rows={rows} onFilm={onFilm} />
  return (
    <ul className="m-0 grid list-none grid-cols-2 gap-2 px-3 py-0">
      {rows.map((row) => (
        <li key={row.position} className="min-w-0">
          <button type="button" onClick={() => onFilm(row)} aria-haspopup="dialog" className="block w-full text-left transition-transform duration-150 active:scale-[0.985] [touch-action:manipulation]" data-testid="superset-exercise">
            <span className="relative block overflow-hidden rounded-control">
              <ExerciseClip orgId={orgId} exerciseId={row.exercise_id} tappable={false} none={<NoFilm className="aspect-[4/5] w-full" />} />
              <GrowIcon />
            </span>
            <span className="block px-1 pt-2.5"><About row={row} /></span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Three or more: a line each, with a picture when the exercise has one. `then` = what stands between two of them ("vila 30 s"). */
function Lines({ orgId, rows, then, onFilm }: { orgId: string; rows: SnapshotRow[]; then?: Array<string | null>; onFilm: (row: SnapshotRow) => void }) {
  const images = useExerciseImages(orgId).data
  const pictures = rows.some((r) => images?.[r.exercise_id])
  return (
    <ul className="m-0 list-none px-3 py-0">
      {rows.map((row, i) => (
        <li key={row.position}>
          <button type="button" onClick={() => onFilm(row)} aria-haspopup="dialog" className="flex min-h-[56px] w-full items-center gap-3.5 rounded-control px-2 py-1.5 text-left active:bg-paper [touch-action:manipulation]" data-testid="superset-exercise">
            {pictures ? (images?.[row.exercise_id] ? <img src={images[row.exercise_id]} alt="" loading="lazy" decoding="async" className="aspect-[4/5] w-[84px] shrink-0 rounded-chip bg-paper-2 object-cover" /> : <NoFilm className="aspect-[4/5] w-[84px] shrink-0 rounded-chip" />) : null}
            <span className="min-w-0 flex-1"><About row={row} large /></span>
          </button>
          {then?.[i] ? <p className="px-2 py-1 text-[0.9rem] text-muted" data-testid="block-rest">{then[i]}</p> : null}
        </li>
      ))}
    </ul>
  )
}

/** The place of a film beside one that has it: a dumbbell on the tint, not a hole. */
export function NoFilm({ className }: { className: string }) {
  return <span className={`flex items-center justify-center bg-accent-tint text-accent ${className}`} aria-hidden="true"><NavIcon name="dumbbell" /></span>
}

/** "It gets larger": two arrows out, on the corner of a small film. */
function GrowIcon() {
  return (
    <span className="absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-ink/55 text-paper" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round"><path d="M14 5h5v5M19 5l-6 6M10 19H5v-5M5 19l6-6" /></svg>
    </span>
  )
}
