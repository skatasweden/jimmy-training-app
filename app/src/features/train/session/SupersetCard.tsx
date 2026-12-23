import { Fragment, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { SESSION_LIMITS, type ActualSetInput, type CoachStep, type PreviousSets, type SetLog, type SnapshotRow } from '@/hooks/useSessions'
import { comingText, formatClock, guideChips, loggedText, nameReps, setFields, targetText } from '@/lib/coach'
import { breakAfterSlash } from '@/lib/text'
import { hasPair, setForVariant, useVariant } from '@/lib/variant'
import { PRIMARY, QUIET_SMALL } from '@/components/soft/soft'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useOwnText } from '@/hooks/useOwnText'
import { goInHand, restBeforeNext, roundsOf } from './coach/flow'
import { CheckIcon, ChevronDownIcon, ClockIcon, PlayIcon, PlusIcon, VideoIcon } from './icons'
import { editKey, LINK, PreviousLine, readValues, SetFields, startValues, type SetSlot, type SetValues } from './SetFields'

/** A set of the superset: every one has its step in the script. */
type Slot = SetSlot & { step: CoachStep }
export interface LoggedSet { slot: SetSlot; values: ActualSetInput }

const isDone = (s: SetSlot) => !!s.log && s.log.outcome !== 'skipped'

/**
 * An ordinary superset (exercises that share a letter, without a clock around them) as ONE card. Its
 * rounds are listed like the sets of an exercise: the ones that are done, the one in hand, the ones
 * to come. In the round in hand, the exercises that are done in one go stand together over one
 * button: "Klar" ticks them all, and the rest starts once, after the last one. A rest between two
 * exercises, or a set with a clock of its own, ends the go; what comes after it waits under it.
 *
 * An exercise is one line with its numbers. Tapping it unfolds its steppers and everything about that
 * one exercise: the note, the last time, technique, swap, skip. A line that lacks a number (kilos
 * nobody has given) is unfolded from the start. What is typed is kept until the set is ticked.
 *
 * Order, rounds and rests are the script's (coach/flow.ts reads them); nothing here decides one.
 */
export function SupersetCard({ cardRef, number, rows, slots, logs, typed, onType, previousOf, activeKey, open, moreAfter, clockStep, onShowClock, onPick, onLog, onSkip, onUnlog, onStartClock, onAddRound, onSkipExercise, onSwap, onTechnique }: {
  cardRef?: (el: HTMLLIElement | null) => void
  number: number
  /** The exercises, in order. */
  rows: SnapshotRow[]
  /** Every set of the superset in performing order, added rounds included. */
  slots: Slot[]
  logs: SetLog[]
  /** What is typed for a set and not logged yet, by SetFields.tsx editKey. The player keeps it: the clock logs it too. */
  typed: Record<string, SetValues>
  onType: (key: string, values: SetValues) => void
  previousOf: (row: SnapshotRow) => PreviousSets | null
  activeKey: string | null
  open: boolean
  /** Something is left to do outside this superset: its last go rests too. */
  moreAfter: boolean
  /** The set a work clock is running for, by its key (null = none). */
  clockStep: string | null
  onShowClock: () => void
  onPick: (key: string) => void
  /** The sets done in one go, in order (one when a ticked set is corrected). */
  onLog: (sets: LoggedSet[]) => void
  onSkip: (slots: SetSlot[]) => void
  onUnlog: (slot: SetSlot) => void
  onStartClock: (slot: SetSlot, seconds: number, values: ActualSetInput) => void
  onAddRound: () => void
  /** Skip what is left of one exercise; the others go on. */
  onSkipExercise: (row: SnapshotRow) => void
  onSwap: (row: SnapshotRow) => void
  onTechnique: (row: SnapshotRow) => void
}) {
  const exName = useExerciseName()
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  const variant = useVariant()
  /** Which lines the person has folded or unfolded (SetFields.tsx editKey). */
  const [unfolded, setUnfolded] = useState<Record<string, boolean>>({})

  const rowOf = (slot: SetSlot) => rows.find((r) => r.position === slot.position)!
  const nameOf = (slot: SetSlot) => exName(rowOf(slot).exercise)
  const keyOf = (slot: SetSlot) => editKey(rowOf(slot), slot, variant)
  const startOf = (slot: SetSlot) => startValues(rowOf(slot), slot, logs, variant, i18n.language)
  const valuesOf = (slot: SetSlot) => typed[keyOf(slot)] ?? startOf(slot)

  const steps = slots.map((s) => s.step)
  const total = steps.length > 0 ? roundsOf(steps, steps[0]) : 0
  const rounds = Array.from({ length: total }, (_, i) => slots.filter((s) => s.step.round === i + 1))
  const answered = rounds.map((r) => r.every((s) => s.log))
  const complete = answered.every(Boolean) && slots.some(isDone)
  const first = slots.find((s) => !s.log) ?? slots[0]

  const active = open ? slots.find((s) => s.key === activeKey) ?? null : null
  const go = active ? goInHand(steps, active.step, (st) => !slots[steps.indexOf(st)].log).map((st) => slots[steps.indexOf(st)]) : []

  /** What a set came to, or what it asks for. */
  const words = (s: Slot) => (isDone(s) ? nameReps(loggedText(s.log!, t, i18n.language), s.log!.reps, t) : '') || comingText(rowOf(s), s.step, logs, variant, t)

  /** One line that takes something in hand: a whole round, or one exercise of the round in hand. */
  const line = (sets: Slot[], n: number, content: ReactNode, label?: string) => {
    const all = sets.every((s) => s.log)
    const done = all && sets.some(isDone)
    return (
      <button type="button" onClick={() => onPick((sets.find((s) => !s.log) ?? sets[0]).key)} aria-label={label} className="flex min-h-[52px] w-full items-center gap-3 rounded-control px-2 py-1.5 text-left active:bg-paper [touch-action:manipulation]" data-testid={label ? 'round-row' : 'set-row'} data-logged={all}>
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[0.85rem] font-semibold tabular-nums ${done ? 'bg-accent text-paper' : 'bg-paper-2 text-muted'}`}>{done ? <CheckIcon size={18} /> : n}</span>
        <span className={`min-w-0 flex-1 text-[1.05rem] leading-[1.35] tabular-nums ${done ? 'text-ink' : all ? 'text-faint line-through' : 'text-muted'}`}>{content}</span>
        {all && !done ? <span className="shrink-0 text-[0.8rem] text-faint">{t('sessions:coach.skipped')}</span> : null}
        {sets.some((s) => s.log?.outcome === 'adjusted') ? <span className="shrink-0 text-[0.8rem] text-faint">{t('sessions:coach.changed')}</span> : null}
      </button>
    )
  }

  /** A round in one line: "3 × 60 kg + 3 × 80 kg", with the names when not every exercise is in it. */
  const roundLine = (sets: Slot[], n: number) => {
    const shown = sets.some(isDone) && sets.every((s) => s.log) ? sets.filter(isDone) : sets
    const parts = shown.map((s) => ({ key: s.key, name: shown.length < rows.length ? `${nameOf(s)} ` : '', ask: words(s) }))
    // "12 × 122,5 kg" is never split over two lines; a load written as words may be long, and wraps
    const content = parts.map((p, i) => <Fragment key={p.key}>{i > 0 ? ' + ' : ''}{breakAfterSlash(p.name)}<span className={p.ask.length <= 24 ? 'whitespace-nowrap' : ''}>{p.ask}</span></Fragment>)
    return line(sets, n, content, `${t('sessions:coach.roundOf', { n, total })}: ${parts.map((p) => p.name + p.ask).join(' + ')}`)
  }
  const setLine = (s: Slot, n: number) => line([s], n, <><span className="block text-[0.88rem] text-muted">{breakAfterSlash(nameOf(s))}</span>{words(s)}</>)

  /** The round in hand: what is done of it, the go with its button, what waits after it. */
  const roundInHand = (sets: Slot[], n: number) => {
    const from = sets.indexOf(go[0])
    const rest = (list: Slot[]) => list.filter((s) => !go.includes(s)).map((s) => <li key={s.key}>{setLine(s, n)}</li>)
    return (
      <ul className="m-0 list-none p-0">
        {rest(sets.slice(0, from))}
        <li>{goEditor(sets, n)}</li>
        {rest(sets.slice(from))}
      </ul>
    )
  }

  const goEditor = (sets: Slot[], n: number) => {
    const one = go[0]
    const correcting = isDone(one)
    const seconds = one.step.work_s !== null && !correcting ? readValues(rowOf(one), one, valuesOf(one)).time_s ?? 0 : null
    const running = go.some((s) => s.key === clockStep)
    const waiting = (st: CoachStep) => { const s = slots[steps.indexOf(st)]; return !s.log && !go.includes(s) }
    const rest = moreAfter || steps.some(waiting) ? restBeforeNext(steps, go[go.length - 1].step, waiting, rows) : null
    const then = sets.find((s) => waiting(s.step))
    const log = () => onLog(go.map((slot) => ({ slot, values: readValues(rowOf(slot), slot, valuesOf(slot)) })))
    return (
      <div className="my-1 scroll-mb-28 scroll-mt-24 animate-rise rounded-control bg-paper p-4" data-testid="set-editor" data-hand>
        <p className="text-[0.9rem] font-semibold text-accent">{t('sessions:coach.roundOf', { n, total })}</p>
        <ul className="m-0 list-none p-0">
          {go.map((s, i) => (
            <li key={s.key}>
              {i > 0 ? <p className="text-[0.88rem] font-medium leading-[1.3] text-accent" data-testid="straight-on">{t('workouts:superset.direct')}</p> : null}
              {exerciseLine(s, correcting, running)}
            </li>
          ))}
        </ul>
        <div className="mt-3">
          {running ? (
            <button type="button" onClick={onShowClock} className={PRIMARY}><ClockIcon size={20} />{t('sessions:coach.expand')}</button>
          ) : seconds !== null ? (
            <button type="button" disabled={seconds < 1} onClick={() => onStartClock(one, seconds, readValues(rowOf(one), one, valuesOf(one)))} className={PRIMARY}><PlayIcon size={20} />{t('sessions:coach.startClock', { time: formatClock(seconds) })}</button>
          ) : (
            <button type="button" onClick={log} className={PRIMARY}><CheckIcon size={22} />{correcting ? t('sessions:coach.save') : t('sessions:coach.done')}</button>
          )}
          {correcting || !(rest || then) ? null : (
            <p className="mt-3 text-center text-[0.88rem] leading-[1.35] text-muted" data-testid="go-then">{rest ? t('sessions:coach.restAfter', { time: formatClock(rest) }) : t('sessions:coach.straightOn', { name: nameOf(then!) })}</p>
          )}
          {!running ? (
            <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2">
              {seconds !== null ? <button type="button" onClick={log} className={LINK}>{t('sessions:coach.doneNoClock')}</button> : null}
              {one.log
                ? <button type="button" onClick={() => onUnlog(one)} className={LINK}>{t('sessions:coach.undo')}</button>
                : <button type="button" onClick={() => onSkip(go)} className={LINK}>{t('sessions:coach.skipSet')}</button>}
            </div>
          ) : null}
        </div>
      </div>
    )
  }

  const exerciseLine = (slot: Slot, correcting: boolean, running: boolean) => {
    const row = rowOf(slot)
    const key = keyOf(slot)
    const isUnfolded = unfolded[key] ?? (correcting || lacksValue(row, slot, startOf(slot)))
    return (
      <ExerciseLine
        row={row} slot={slot} values={valuesOf(slot)} unfolded={isUnfolded} previous={previousOf(row)}
        onToggle={() => setUnfolded((u) => ({ ...u, [key]: !isUnfolded }))}
        onChange={(values) => onType(key, values)}
        onSkipInRound={go.length > 1 ? () => onSkip([slot]) : null}
        onSkipExercise={correcting || running ? null : () => onSkipExercise(row)}
        onSwap={() => onSwap(row)} onTechnique={() => onTechnique(row)}
      />
    )
  }

  const roundsText = t('workouts:wod.rounds', { count: total })
  return (
    <li ref={cardRef} className={`scroll-mt-24 rounded-card bg-surface shadow-card transition-shadow duration-300 ${open ? 'ring-1 ring-accent/15' : ''}`} data-testid="superset-card" data-open={open} data-complete={complete}>
      <button type="button" onClick={() => first && onPick(first.key)} aria-expanded={open} className="flex w-full items-center gap-4 p-4 text-left [touch-action:manipulation]">
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[1rem] font-semibold tabular-nums ${complete ? 'bg-accent text-paper' : open ? 'bg-accent-tint text-accent' : 'bg-paper-2 text-muted'}`}>
          {complete ? <CheckIcon size={22} className="animate-pop" /> : number}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-[1.2rem] font-semibold leading-[1.2] text-ink">{t('workouts:superset.title')}</span>
          <span className="mt-1 block text-[0.9rem] leading-[1.35] text-muted [text-wrap:pretty]">{open ? roundsText : `${roundsText} · ${rows.map((r) => breakAfterSlash(exName(r.exercise))).join(' + ')}`}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1" aria-label={t('sessions:coach.roundsProgress', { done: answered.filter(Boolean).length, total })}>
          {total <= 8
            ? rounds.map((r, i) => <span key={i} className={`h-2 w-2 rounded-full ${answered[i] ? (r.some(isDone) ? 'bg-accent' : 'bg-faint') : 'bg-paper-3'}`} />)
            : <span className="text-[0.85rem] tabular-nums text-muted">{answered.filter(Boolean).length}/{total}</span>}
        </span>
      </button>

      {open ? (
        <div className="animate-rise px-4 pb-4">
          <ol className="m-0 list-none p-0">
            {rounds.map((sets, i) => <li key={i}>{active && sets.includes(active) ? roundInHand(sets, i + 1) : roundLine(sets, i + 1)}</li>)}
          </ol>
          {total < SESSION_LIMITS.setsMax ? (
            <div className="mt-3"><button type="button" onClick={onAddRound} className={QUIET_SMALL}><PlusIcon size={18} />{t('sessions:coach.addRound')}</button></div>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

/** A number nobody has given and only the person can: not the count of "as many as possible" on a clock, nor kilos on a bodyweight set. */
function lacksValue(row: SnapshotRow, slot: Slot, values: SetValues): boolean {
  const { max, load } = slot.step.set
  return setFields(row, slot.planned).some((f) => values[f] === '' && !(slot.step.work_s !== null && f === max) && !(f === 'weight_kg' && load.kind === 'bodyweight'))
}

/** One exercise of the go in hand: its name and numbers on a line, everything else about it under it when it is tapped. */
function ExerciseLine({ row, slot, values, unfolded, previous, onToggle, onChange, onSkipInRound, onSkipExercise, onSwap, onTechnique }: {
  row: SnapshotRow
  slot: Slot
  values: SetValues
  unfolded: boolean
  previous: PreviousSets | null
  onToggle: () => void
  onChange: (values: SetValues) => void
  /** null = the go is this one exercise: "Hoppa över" under the button says the same. */
  onSkipInRound: (() => void) | null
  onSkipExercise: (() => void) | null
  onSwap: () => void
  onTechnique: () => void
}) {
  const exName = useExerciseName()
  const own = useOwnText()
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  const variant = useVariant()
  const set = setForVariant(slot.step.set, variant)
  const { reps = null, weight_kg = null, time_s = null, distance_m = null, calories = null } = readValues(row, slot, values)
  const numbers = loggedText({ reps, weight_kg, time_s, distance_m, calories }, t, i18n.language)
  // what the numbers do not say themselves: a range, "max", a share of the max, a zone, RPE, the tempo
  const says = !!set.reps_range || !!set.max || set.rpe !== undefined || set.rir !== undefined || hasPair(set) || !(['kg', 'bodyweight'].includes(set.load.kind) || (set.load.kind === 'free' && !set.load.text))
  const guide = slot.step.guide
  const ask = [
    says ? targetText(set, t) : null,
    ...(guide ? guideChips({ set, guide: { ...guide, kg: null } }, t, i18n.language) : []),
    row.prescription.tempo ? t('workouts:summary.tempo', { tempo: row.prescription.tempo }) : null,
  ].filter(Boolean).join(' · ')
  const notes = row.prescription.notes ? own.text(row.prescription.notes, row.prescription.notes_translations) : null

  return (
    <div data-testid="superset-exercise" data-unfolded={unfolded}>
      <button type="button" onClick={onToggle} aria-expanded={unfolded} className="flex min-h-[52px] w-full items-center gap-3 py-2 text-left active:opacity-60 [touch-action:manipulation]">
        <span className="min-w-0 flex-1">
          <span className="block text-[1rem] font-semibold leading-[1.25] text-ink">{breakAfterSlash(exName(row.exercise))}</span>
          {row.swapped_from ? <span className="mt-0.5 block text-[0.85rem] leading-[1.35] text-muted" data-testid="swapped-from">{t('sessions:player.swappedFrom', { name: exName(row.swapped_from) })}</span> : null}
          {!unfolded ? <span className="mt-1 block font-display text-[1.6rem] font-medium leading-[1.1] tabular-nums text-ink" data-testid="exercise-numbers">{nameReps(numbers, reps, t) || targetText(set, t)}</span> : null}
          {ask ? <span className="mt-1 block text-[0.88rem] leading-[1.35] tabular-nums text-muted">{ask}</span> : null}
          {notes && !unfolded ? <span className="mt-1 line-clamp-2 text-[0.88rem] leading-[1.4] text-muted">{notes}</span> : null}
        </span>
        <ChevronDownIcon size={20} className={`shrink-0 text-muted transition-transform duration-150 ${unfolded ? 'rotate-180' : ''}`} />
      </button>
      {unfolded ? (
        <div className="animate-rise pb-3">
          {notes ? <p className="mb-3 text-[0.95rem] leading-[1.5] text-ink whitespace-pre-line">{notes}</p> : null}
          <PreviousLine previous={previous} />
          <SetFields row={row} slot={slot} values={values} onChange={(f, v) => onChange({ ...values, [f]: v })} />
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={onTechnique} className={QUIET_SMALL}><VideoIcon size={18} />{t('sessions:coach.technique')}</button>
            <button type="button" onClick={onSwap} className={QUIET_SMALL}>{t('sessions:player.swap')}</button>
            {onSkipInRound ? <button type="button" onClick={onSkipInRound} className={LINK}>{t('sessions:coach.skipInRound')}</button> : null}
            {onSkipExercise ? <button type="button" onClick={onSkipExercise} className={LINK}>{t('sessions:coach.skipExercise')}</button> : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
