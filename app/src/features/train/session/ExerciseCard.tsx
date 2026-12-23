import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ActualSetInput, CoachStep, PreviousSets, SetLog, SnapshotRow } from '@/hooks/useSessions'
import type { SetTarget } from '@/hooks/useWorkouts'
import { FIELD_STEP, formatClock, formatNumber, guideChips, kgBasis, levelWord, loggedText, previousText, setFields, startingValues, targetOnly, targetText, type SetField } from '@/lib/coach'
import { summarizePrescription } from '@/lib/prescription'
import { parseNum } from '@/lib/session'
import { breakAfterSlash } from '@/lib/text'
import { SESSION_LIMITS } from '@/hooks/useSessions'
import { CheckIcon, ClockIcon, PlayIcon, PlusIcon, VideoIcon } from './icons'
import { FACT, PRIMARY, QUIET_SMALL } from '@/components/soft/soft'
import { ZoneBars } from '@/components/ui/ZoneBars'
import { Stepper } from './Stepper'
import { VariantPicker } from '@/components/workout/VariantPicker'
import { hasPair, setForVariant, useVariant } from '@/lib/variant'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useOwnText } from '@/hooks/useOwnText'

/** One set of a row as the card shows it: planned and / or logged. `step` is its place in the coach script (null for an extra set). */
export interface SetSlot {
  key: string
  position: number
  setNumber: number
  planned: SetTarget | null
  log: SetLog | null
  step: CoachStep | null
}

/** A text action under the big button: quiet words, still a 44px target. */
const LINK = 'min-h-[44px] whitespace-nowrap px-2 text-[0.92rem] text-muted underline decoration-line underline-offset-4 [touch-action:manipulation]'

const FIELD_MAX: Record<SetField, number> = { reps: 999, weight_kg: 1000, time_s: 36_000, distance_m: 1_000_000, calories: 9_999 }

/**
 * One exercise of the session as a soft card. Closed it is the overview line (name, what it asks
 * for, a dot per set). Open it lists the sets: the ones that are done with what was done, the one
 * in hand as an editor (plus / minus on every value, then "Klar" — or "Starta" when the set is
 * timed), the ones to come. Any set can be tapped to take it in hand, so the order is the
 * athlete's to change. The open card also says, in one quiet line, what was done the last time.
 */
export function ExerciseCard({ cardRef, number, row, label, slots, logs, previous, activeKey, open, clockStep, onShowClock, onPick, onLog, onSkip, onUnlog, onStartClock, onAddSet, onSkipExercise, onTechnique }: {
  cardRef?: (el: HTMLLIElement | null) => void
  number: number
  row: SnapshotRow
  label: string | null
  slots: SetSlot[]
  logs: SetLog[]
  /** The sets of the latest completed session that logged this exercise (null = never logged before). */
  previous: PreviousSets | null
  activeKey: string | null
  open: boolean
  /** The coach step a work clock is running for (null = none). Starting another set's clock saves the running one first. */
  clockStep: number | null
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
  const summary = summarizePrescription(row.prescription, t as never)
  const first = slots.find((s) => !s.log) ?? slots[0]
  const variant = useVariant()
  const before = open ? previousText(previous, t, i18n.language) : null

  return (
    <li ref={cardRef} className={`scroll-mt-24 rounded-card bg-surface shadow-card transition-shadow duration-300 ${open ? 'ring-1 ring-accent/15' : ''}`} data-testid="exercise-card" data-open={open} data-complete={complete}>
      <button type="button" onClick={() => first && onPick(first.key)} aria-expanded={open} className="flex w-full items-center gap-4 p-4 text-left [touch-action:manipulation]">
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[1rem] font-semibold tabular-nums ${complete ? 'bg-accent text-paper' : open ? 'bg-accent-tint text-accent' : 'bg-paper-2 text-muted'}`}>
          {complete ? <CheckIcon size={22} className="animate-pop" /> : label ?? number}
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
          {before && previous ? (
            <p className="mb-2 px-2 text-[0.88rem] leading-[1.4] tabular-nums text-muted" data-testid="previous-line">
              {/* the Swedish short month ends in a full stop ("23 nov.") — not before the colon */}
              {t('sessions:coach.previous', { date: new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short' }).format(new Date(previous.date)).replace(/\.$/, ''), sets: before })}
            </p>
          ) : null}
          <ul className="m-0 list-none p-0">
            {slots.map((slot) => (
              <li key={slot.key}>
                {slot.key === activeKey ? (
                  // keyed on the guide's kilos too: a top set that was just logged is a new starting weight for the back-off sets
                  <SetEditor
                    key={`${slot.key}:${slot.log?.id ?? 'new'}:${slot.step?.guide?.kg ?? ''}:${slot.planned && hasPair(slot.planned) ? variant ?? '' : ''}`}
                    row={row} slot={slot} logs={logs} total={slots.length} clockStep={clockStep} onShowClock={onShowClock}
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

const text = (n: number | null | undefined, locale: string) => (n === null || n === undefined ? '' : formatNumber(n, locale))

/**
 * The set in hand. The values start from what was logged, or from the set before it when that one
 * was changed, or from the plan; each has a stepper. A timed set starts its clock from here — the
 * clock ticks the set off when it runs out — and can still be ticked off by hand.
 *
 * A relative ask comes with the person's own numbers (the step's guide): a zone is its level word
 * with the targets as chips, a share of a max is the kilos — which is also where the kilo stepper
 * starts. The page shows these, it never asks for them; without a guide the relative ask stands alone.
 */
function SetEditor({ row, slot, logs, total, clockStep, onShowClock, onLog, onSkip, onUnlog, onStartClock }: {
  row: SnapshotRow
  slot: SetSlot
  logs: SetLog[]
  total: number
  clockStep: number | null
  onShowClock: () => void
  onLog: (values: ActualSetInput) => void
  onSkip: () => void
  onUnlog: () => void
  onStartClock: (seconds: number, values: ActualSetInput) => void
}) {
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  const variant = useVariant()
  const planned = slot.planned ? setForVariant(slot.planned, variant) : null
  const fields = setFields(row, slot.planned)
  const [values, setValues] = useState<Record<SetField, string>>(() => {
    const start = startingValues(row, slot.setNumber, logs, slot.step?.guide?.kg ?? null, variant)
    return { reps: text(start.reps, i18n.language), weight_kg: text(start.weight_kg, i18n.language), time_s: text(start.time_s, i18n.language), distance_m: text(start.distance_m, i18n.language), calories: text(start.calories, i18n.language) }
  })
  const timed = fields.includes('time_s')
  // a skipped set taken back in hand is done after all (§10: come back to it later) — it starts and ticks like a fresh one
  const logged = !!slot.log && slot.log.outcome !== 'skipped'
  const read = (): ActualSetInput => Object.fromEntries(fields.map((f) => [f, parseNum(values[f])]))
  const seconds = parseNum(values.time_s) ?? 0
  const rest = slot.step?.rest_after_s ?? null
  const running = slot.step !== null && clockStep === slot.step.index
  const guide = slot.step?.guide ?? null
  const level = levelWord(guide, t)
  const chips = guideChips(slot.step, t, i18n.language)
  const basis = kgBasis(guide, t, i18n.language)

  return (
    <div className="my-1 animate-rise rounded-control bg-paper p-4" data-testid="set-editor">
      {/* at 320px a long ask ("20 min · 87,5 % av FTP") goes under the label instead of being cut */}
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="whitespace-nowrap text-[0.9rem] font-semibold text-accent">
          {slot.planned ? t('sessions:coach.setOf', { n: slot.setNumber, total }) : t('sessions:coach.extraSetN', { n: slot.setNumber })}
        </span>
        {slot.planned ? <span className="min-w-0 text-[0.9rem] tabular-nums text-muted" data-testid="set-ask">{level ? targetOnly(planned, t) : targetText(planned, t)}</span> : null}
      </div>
      {level || chips.length > 0 ? (
        <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1.5 tabular-nums" data-testid="set-guide">
          {level && guide?.zone ? (
            <span className="mr-1 flex items-center gap-2 font-display text-[1.5rem] font-semibold leading-none text-ink">
              <ZoneBars zone={guide.zone} size={20} className="text-accent" />{level}
            </span>
          ) : null}
          {chips.map((c) => <span key={c} className={FACT}>{c}</span>)}
          {basis ? <span className="text-[0.85rem] text-muted">{basis}</span> : null}
        </div>
      ) : null}
      {slot.planned && hasPair(slot.planned) ? <VariantPicker className="mb-4" /> : null}
      <div className="space-y-3">
        {fields.map((f) => (
          <Stepper key={f} label={t(`sessions:coach.field.${f}`)} value={values[f]} onChange={(v) => setValues((prev) => ({ ...prev, [f]: v }))} step={f === 'distance_m' && (slot.planned?.distance_m ?? 1000) < 200 ? 10 : FIELD_STEP[f]} max={FIELD_MAX[f]} decimal={f === 'weight_kg'} />
        ))}
      </div>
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
