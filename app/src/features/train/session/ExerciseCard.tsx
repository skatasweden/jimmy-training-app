import { useTranslation } from 'react-i18next'
import type { ActualSetInput, PreviousSets, SetLog, SnapshotRow } from '@/hooks/useSessions'
import { formatClock, formatNumber, levelWord, loggedText, setFields, targetOnly, targetText } from '@/lib/coach'
import { summarizePrescription } from '@/lib/prescription'
import { breakAfterSlash } from '@/lib/text'
import { SESSION_LIMITS } from '@/hooks/useSessions'
import { CheckIcon, ClockIcon, PlayIcon, PlusIcon, VideoIcon } from './icons'
import { PRIMARY, QUIET_SMALL } from '@/components/soft/soft'
import { editKey, LINK, PreviousLine, readValues, SetFields, startValues, type SetSlot, type SetValues } from './SetFields'
import { setForVariant, useVariant } from '@/lib/variant'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useOwnText } from '@/hooks/useOwnText'

/**
 * One exercise of the session as a soft card. Closed it is the overview line (name, what it asks
 * for, a dot per set). Open it lists the sets: the ones that are done with what was done, the one
 * in hand as an editor (plus / minus on every value, then "Klar" — or "Starta" when the set is
 * timed), the ones to come. Any set can be tapped to take it in hand, so the order is the
 * athlete's to change. The open card also says, in one quiet line, what was done the last time.
 */
export function ExerciseCard({ cardRef, number, row, slots, moreAfter, rests, logs, typed, onType, previous, activeKey, open, clockStep, onShowClock, onPick, onLog, onSkip, onUnlog, onStartClock, onAddSet, onSkipExercise, onTechnique }: {
  cardRef?: (el: HTMLLIElement | null) => void
  number: number
  row: SnapshotRow
  slots: SetSlot[]
  /** Something outside this exercise is left to do: its last set is followed by a rest. */
  moreAfter: boolean
  /** The rest that is played after each planned set (lib/superset.ts playedRests), for the overview line. */
  rests: Array<number | null>
  logs: SetLog[]
  /** What is typed for a set and not logged yet, by SetFields.tsx editKey. The player keeps it: the clock logs it too. */
  typed: Record<string, SetValues>
  onType: (key: string, values: SetValues) => void
  /** The sets of the latest completed session that logged this exercise (null = never logged before). */
  previous: PreviousSets | null
  activeKey: string | null
  open: boolean
  /** The set a work clock is running for, by its key (null = none). Starting another set's clock saves the running one first. */
  clockStep: string | null
  onShowClock: () => void
  onPick: (key: string) => void
  onLog: (slot: SetSlot, values: ActualSetInput) => void
  onSkip: (slot: SetSlot) => void
  onUnlog: (slot: SetSlot) => void
  onStartClock: (slot: SetSlot, seconds: number, values: ActualSetInput) => void
  onAddSet: () => void
  onSkipExercise: () => void
  onTechnique: () => void
}) {
  const exName = useExerciseName()
  const own = useOwnText()
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  const loggedCount = slots.filter((s) => s.log).length
  // every set answered and something actually done — an exercise skipped as a whole never shows the done check (§10)
  const complete = slots.length > 0 && loggedCount === slots.length && slots.some((sl) => sl.log && sl.log.outcome !== 'skipped')
  const summary = summarizePrescription(row.prescription, t as never, rests)
  const first = slots.find((s) => !s.log) ?? slots[0]
  const variant = useVariant()

  return (
    <li ref={cardRef} className={`scroll-mt-24 rounded-card bg-surface shadow-card transition-shadow duration-300 ${open ? 'ring-1 ring-accent/15' : ''}`} data-testid="exercise-card" data-open={open} data-complete={complete}>
      <button type="button" onClick={() => first && onPick(first.key)} aria-expanded={open} className="flex w-full items-center gap-4 p-4 text-left [touch-action:manipulation]">
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[1rem] font-semibold tabular-nums ${complete ? 'bg-accent text-paper' : open ? 'bg-accent-tint text-accent' : 'bg-paper-2 text-muted'}`}>
          {complete ? <CheckIcon size={22} className="animate-pop" /> : number}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-[1.2rem] font-semibold leading-[1.2] text-ink">{breakAfterSlash(exName(row.exercise))}</span>
          {/* a summary that needs two lines breaks where it reads well — never a lone "s" on the second line */}
          {row.swapped_from ? <span className="mt-1 block text-[0.85rem] leading-[1.35] text-muted" data-testid="swapped-from">{t('sessions:player.swappedFrom', { name: exName(row.swapped_from) })}</span> : null}
          {summary ? <span className="mt-1 block text-[0.9rem] leading-[1.35] text-muted [text-wrap:pretty]">{summary}</span> : null}
        </span>
        <span className="flex shrink-0 items-center gap-1" aria-label={t('sessions:coach.setsProgress', { done: loggedCount, total: slots.length })}>
          {slots.length <= 8
            ? slots.map((s) => <span key={s.key} className={`h-2 w-2 rounded-full ${s.log ? (s.log.outcome === 'skipped' ? 'bg-faint' : 'bg-accent') : 'bg-paper-3'}`} />)
            : <span className="text-[0.85rem] tabular-nums text-muted">{loggedCount}/{slots.length}</span>}
        </span>
      </button>

      {open ? (
        <div className="animate-rise px-4 pb-4">
          {row.prescription.notes ? <p className="mb-3 rounded-control bg-paper px-4 py-3 text-[0.95rem] leading-[1.5] text-ink whitespace-pre-line">{own.text(row.prescription.notes, row.prescription.notes_translations)}</p> : null}
          <PreviousLine previous={previous} />
          <ul className="m-0 list-none p-0">
            {slots.map((slot) => (
              <li key={slot.key}>
                {slot.key === activeKey ? (
                  <SetEditor
                    key={editKey(row, slot, variant)}
                    row={row} slot={slot} values={typed[editKey(row, slot, variant)] ?? startValues(row, slot, logs, variant, i18n.language)} onChange={(v) => onType(editKey(row, slot, variant), v)} total={slots.length} clockStep={clockStep} onShowClock={onShowClock}
                    rest={moreAfter || slots.some((o) => o.key !== slot.key && !o.log) ? slot.step?.rest_after_s ?? null : null}
                    onLog={(v) => onLog(slot, v)} onSkip={() => onSkip(slot)} onUnlog={() => onUnlog(slot)} onStartClock={(s, v) => onStartClock(slot, s, v)}
                  />
                ) : (
                  <button type="button" onClick={() => onPick(slot.key)} className="flex min-h-[52px] w-full items-center gap-3 rounded-control px-2 text-left active:bg-paper [touch-action:manipulation]" data-testid="set-row" data-logged={!!slot.log}>
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[0.85rem] font-semibold tabular-nums ${slot.log && slot.log.outcome !== 'skipped' ? 'bg-accent text-paper' : 'bg-paper-2 text-muted'}`}>
                      {slot.log && slot.log.outcome !== 'skipped' ? <CheckIcon size={18} /> : slot.setNumber}
                    </span>
                    <span className={`min-w-0 flex-1 text-[1.05rem] tabular-nums ${slot.log ? (slot.log.outcome === 'skipped' ? 'text-faint line-through' : 'text-ink') : 'text-muted'}`}>
                      {slot.log && slot.log.outcome !== 'skipped' ? loggedText(slot.log, t, i18n.language) || targetText(slot.planned, t) : targetText(slot.planned ? setForVariant(slot.planned, variant) : null, t) || t('sessions:coach.extraSet')}
                      {!slot.log && slot.step?.guide?.kg ? <span className="whitespace-nowrap text-faint"> · {formatNumber(slot.step.guide.kg, i18n.language)} kg</span> : null}
                    </span>
                    {slot.log?.outcome === 'skipped' ? <span className="shrink-0 text-[0.8rem] text-faint">{t('sessions:coach.skipped')}</span> : null}
                    {slot.log?.outcome === 'adjusted' ? <span className="shrink-0 text-[0.8rem] text-faint">{t('sessions:coach.changed')}</span> : null}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={onTechnique} className={QUIET_SMALL}><VideoIcon size={18} />{t('sessions:coach.technique')}</button>
            {slots.length < SESSION_LIMITS.setsMax ? (
              <button type="button" onClick={onAddSet} className={QUIET_SMALL}><PlusIcon size={18} />{t('sessions:coach.addSet')}</button>
            ) : null}
            {loggedCount === 0 ? (
              <button type="button" onClick={onSkipExercise} className={LINK}>{t('sessions:coach.skipExercise')}</button>
            ) : null}
          </div>
        </div>
      ) : null}
    </li>
  )
}

/**
 * The set in hand. The values start from what was logged, or from the set before it when that one
 * was changed, or from the plan; each has a stepper. A timed set starts its clock from here — the
 * clock ticks the set off when it runs out — and can still be ticked off by hand.
 *
 * A relative ask comes with the person's own numbers (the step's guide): a zone is its level word
 * with the targets as chips, a share of a max is the kilos — which is also where the kilo stepper
 * starts. The page shows these, it never asks for them; without a guide the relative ask stands alone.
 */
function SetEditor({ row, slot, values, onChange, total, rest, clockStep, onShowClock, onLog, onSkip, onUnlog, onStartClock }: {
  row: SnapshotRow
  slot: SetSlot
  values: SetValues
  onChange: (values: SetValues) => void
  total: number
  /** The rest that follows this set, in seconds. */
  rest: number | null
  clockStep: string | null
  onShowClock: () => void
  onLog: (values: ActualSetInput) => void
  onSkip: () => void
  onUnlog: () => void
  onStartClock: (seconds: number, values: ActualSetInput) => void
}) {
  const { t } = useTranslation(['sessions', 'workouts'])
  const variant = useVariant()
  const planned = slot.planned ? setForVariant(slot.planned, variant) : null
  const timed = setFields(row, slot.planned).includes('time_s')
  // a skipped set taken back in hand is done after all (§10: come back to it later) — it starts and ticks like a fresh one
  const logged = !!slot.log && slot.log.outcome !== 'skipped'
  const read = (): ActualSetInput => readValues(row, slot, values)
  const seconds = read().time_s ?? 0
  const running = clockStep === slot.key
  const level = levelWord(slot.step?.guide, t)

  return (
    <div className="my-1 animate-rise rounded-control bg-paper p-4" data-testid="set-editor">
      {/* at 320px a long ask ("20 min · 87,5 % av FTP") goes under the label instead of being cut */}
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="whitespace-nowrap text-[0.9rem] font-semibold text-accent">
          {slot.planned ? t('sessions:coach.setOf', { n: slot.setNumber, total }) : t('sessions:coach.extraSetN', { n: slot.setNumber })}
        </span>
        {slot.planned ? <span className="min-w-0 text-[0.9rem] tabular-nums text-muted" data-testid="set-ask">{level ? targetOnly(planned, t) : targetText(planned, t)}</span> : null}
      </div>
      <SetFields row={row} slot={slot} values={values} onChange={(f, v) => onChange({ ...values, [f]: v })} />
      <div className="mt-4">
        {running ? (
          <button type="button" onClick={onShowClock} className={PRIMARY}><ClockIcon size={20} />{t('sessions:coach.expand')}</button>
        ) : timed && !logged ? (
          // another set's clock may be running: starting this one saves that one first (the player)
          <button type="button" disabled={seconds < 1} onClick={() => onStartClock(seconds, read())} className={PRIMARY}>
            <PlayIcon size={20} />{t('sessions:coach.startClock', { time: formatClock(seconds) })}
          </button>
        ) : (
          <button type="button" onClick={() => onLog(read())} className={PRIMARY}>
            <CheckIcon size={22} />{logged ? t('sessions:coach.save') : t('sessions:coach.done')}
          </button>
        )}
        {!logged && rest ? <p className="mt-3 text-center text-[0.88rem] text-muted">{t('sessions:coach.restAfter', { time: formatClock(rest) })}</p> : null}
        {!running ? (
          <div className="mt-1 flex items-center justify-center gap-2">
            {timed && !logged ? <button type="button" onClick={() => onLog(read())} className={LINK}>{t('sessions:coach.doneNoClock')}</button> : null}
            {slot.log
              ? <button type="button" onClick={onUnlog} className={LINK}>{t('sessions:coach.undo')}</button>
              : <button type="button" onClick={onSkip} className={LINK}>{t('sessions:coach.skipSet')}</button>}
          </div>
        ) : null}
      </div>
    </div>
  )
}
