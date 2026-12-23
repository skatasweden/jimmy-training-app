import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ActualSetInput, SetLog, SnapshotRow } from '@/hooks/useSessions'
import { formatClock, levelWord, setFields, targetOnly, askText } from '@/lib/coach'
import { breakAfterSlash } from '@/lib/text'
import { hasPair, setForVariant, useVariant } from '@/lib/variant'
import { PRIMARY } from '@/components/soft/soft'
import { VariantPicker } from '@/components/workout/VariantPicker'
import { useExerciseName } from '@/hooks/useExerciseName'
import { NAME } from './CardHead'
import { FullLayer } from './FullLayer'
import { CheckIcon, ClockIcon, PlayIcon } from './icons'
import { editKey, LINK, readValues, SetFields, SetGuide, startValues, type SetSlot, type SetValues } from './SetFields'

/** A set with what it is saved with. */
export interface LoggedSet { slot: SetSlot; values: ActualSetInput }
/** One set of the module, with the row it belongs to. */
export interface ModuleSet { row: SnapshotRow; slot: SetSlot }

const isDone = (s: SetSlot) => !!s.log && s.log.outcome !== 'skipped'

/**
 * One set alone on the screen: "Set 2 av 5", what the plan says, plus and minus on each value, and one
 * green button that saves this set and nothing else. In a superset it is one round: everything that is
 * done in one go, an exercise per card, saved with one tap. It opens when a row is tapped and closes
 * when it is saved; the page behind it has not moved.
 *
 * The values start from what was logged, or from the set before it when that one was changed, or from
 * the plan. A timed set starts its clock from here (the clock ticks it off when it runs out) and can
 * still be saved by hand. A relative ask comes with the person's own numbers (the step's guide). What
 * is typed is the player's: the clock logs it too, and the X forgets it.
 */
export function SetModule({ who, title, saveLabel, film, sets, logs, typed, onType, clockStep, onShowClock, onSave, onSkip, onUnlog, onStartClock, onClose }: {
  /** The exercise, or what the round belongs to. */
  who: string | null
  title: string
  saveLabel: string
  /** The exercise's film, when the page does not show it (a row of the list card). */
  film?: ReactNode
  sets: ModuleSet[]
  logs: SetLog[]
  typed: Record<string, SetValues>
  onType: (key: string, values: SetValues) => void
  /** The set a work clock is running for, by its key (null = none). Starting another set's clock saves the running one first. */
  clockStep: string | null
  onShowClock: () => void
  /** `out` = the exercises of the round that were left out. */
  onSave: (sets: LoggedSet[], out: SetSlot[]) => void
  onSkip: (slots: SetSlot[]) => void
  onUnlog: (slots: SetSlot[]) => void
  onStartClock: (slot: SetSlot, seconds: number, values: ActualSetInput) => void
  onClose: () => void
}) {
  const exName = useExerciseName()
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  const variant = useVariant()
  const [out, setOut] = useState<string[]>([])

  const valuesOf = ({ row, slot }: ModuleSet) => typed[editKey(row, slot, variant)] ?? startValues(row, slot, logs, variant, i18n.language)
  const read = (s: ModuleSet): ActualSetInput => readValues(s.row, s.slot, valuesOf(s))
  const one = sets[0]
  const many = sets.length > 1
  const done = sets.filter((s) => isDone(s.slot))
  const running = sets.some((s) => s.slot.key === clockStep)
  // a skipped set taken back is done after all: it starts and saves like a fresh one
  const timed = !many && !isDone(one.slot) && setFields(one.row, one.slot.planned).includes('time_s')
  const seconds = timed ? read(one).time_s ?? 0 : 0
  const big = !many && setFields(one.row, one.slot.planned).length <= 2

  function save() {
    const left = sets.filter((s) => out.includes(s.slot.key))
    if (left.length === sets.length) { onSkip(sets.map((s) => s.slot)); return }
    onSave(sets.filter((s) => !left.includes(s)).map((s) => ({ slot: s.slot, values: read(s) })), left.map((s) => s.slot))
  }

  const plan = ({ slot }: ModuleSet) => {
    const planned = slot.planned ? setForVariant(slot.planned, variant) : null
    const ask = planned && (levelWord(slot.step?.guide, t) ? targetOnly(planned, t) : askText(planned, t))
    return ask ? t('sessions:view.plan', { what: ask }) : null
  }
  const details = (s: ModuleSet) => (
    <>
      <SetGuide slot={s.slot} />
      {s.slot.planned && hasPair(s.slot.planned) ? <VariantPicker className="mt-3" /> : null}
    </>
  )
  const swapped = ({ row }: ModuleSet) => (row.swapped_from ? <p className="mt-1 text-[0.9rem] text-muted">{t('sessions:player.swappedFrom', { name: exName(row.swapped_from) })}</p> : null)

  return (
    <FullLayer label={[who, title].filter(Boolean).join(', ')} closeLabel={running ? t('sessions:actions.close') : t('sessions:view.closeUnsaved')} onClose={onClose} testId="set-module">
      <form className="flex flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); if (running) onShowClock(); else if (!timed) save() }}>
        <div className="px-1 pt-1">
          {who ? <p className="text-[1rem] leading-[1.35] text-muted">{breakAfterSlash(who)}</p> : null}
          <h2 className={`mt-0.5 ${NAME} font-display font-bold leading-[1.05] tracking-[-0.035em] text-ink ${title.length > 14 ? 'text-[1.9rem]' : 'text-[2.7rem]'}`}>{breakAfterSlash(title)}</h2>
          {!many ? <>{plan(one) ? <p className="mt-2 text-[1rem] tabular-nums text-muted" data-testid="set-ask">{plan(one)}</p> : null}{swapped(one)}{details(one)}</> : null}
        </div>
        {film}
        <div className="flex-1 space-y-3 py-5">
          {sets.map((s) => {
            const key = editKey(s.row, s.slot, variant)
            const change = (values: SetValues) => onType(key, values)
            if (!many) return big ? <SetFields key={s.slot.key} row={s.row} slot={s.slot} values={valuesOf(s)} onChange={change} big /> : <div key={s.slot.key} className="rounded-card bg-surface p-4 shadow-card"><SetFields row={s.row} slot={s.slot} values={valuesOf(s)} onChange={change} big={false} /></div>
            const left = out.includes(s.slot.key)
            const name = exName(s.row.exercise)
            return (
              <section key={s.slot.key} className="rounded-card bg-surface px-3 pb-4 pt-3 shadow-card" data-testid="module-exercise" aria-label={name}>
                <div className="mb-3 flex items-start gap-2 pl-1">
                  <div className="min-w-0 flex-1 pt-1.5">
                    <h3 className={`${NAME} font-display text-[1.2rem] font-semibold leading-[1.2] ${left ? 'text-faint line-through' : 'text-ink'}`}>{breakAfterSlash(name)}</h3>
                    {plan(s) ? <p className="mt-0.5 text-[0.9rem] tabular-nums text-muted" data-testid="set-ask">{plan(s)}</p> : null}
                    {swapped(s)}
                    {!left ? details(s) : null}
                  </div>
                  {!isDone(s.slot) ? (
                    <button type="button" onClick={() => setOut((o) => (left ? o.filter((k) => k !== s.slot.key) : [...o, s.slot.key]))} aria-label={`${left ? t('sessions:player.undo') : t('sessions:coach.skipSet')}, ${name}`} className="min-h-[44px] shrink-0 px-2 text-[0.88rem] text-muted underline decoration-line underline-offset-4 [touch-action:manipulation]">{left ? t('sessions:player.undo') : t('sessions:coach.skipSet')}</button>
                  ) : null}
                </div>
                {!left ? <SetFields row={s.row} slot={s.slot} values={valuesOf(s)} onChange={change} big={false} of={name} /> : null}
              </section>
            )
          })}
        </div>
        <div className="sticky bottom-0 -mx-4 bg-gradient-to-t from-paper from-75% to-transparent px-4 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-6">
          {running ? (
            <button type="submit" className={PRIMARY}><ClockIcon size={20} />{t('sessions:coach.expand')}</button>
          ) : timed ? (
            <button type="button" disabled={seconds < 1} onClick={() => onStartClock(one.slot, seconds, read(one))} className={PRIMARY}><PlayIcon size={20} />{t('sessions:coach.startClock', { time: formatClock(seconds) })}</button>
          ) : (
            <button type="submit" className={PRIMARY}><CheckIcon size={22} />{saveLabel}</button>
          )}
          <div className="flex min-h-[44px] flex-wrap items-center justify-center">
            {timed && !running ? <button type="button" onClick={save} className={LINK}>{t('sessions:coach.doneNoClock')}</button> : null}
            {running ? null : done.length > 0
              ? <button type="button" onClick={() => onUnlog(done.map((s) => s.slot))} className={LINK}>{t('sessions:view.removeLog')}</button>
              : one.slot.log
                ? <button type="button" onClick={() => onUnlog(sets.map((s) => s.slot))} className={LINK}>{t('sessions:view.unskip')}</button>
                : <button type="button" onClick={() => onSkip(sets.map((s) => s.slot))} className={LINK}>{t(sets.length > 1 ? 'sessions:view.skipRound' : 'sessions:coach.skipSet')}</button>}
          </div>
        </div>
      </form>
    </FullLayer>
  )
}
