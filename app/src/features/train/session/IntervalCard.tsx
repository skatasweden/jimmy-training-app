import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PreviousSets, SnapshotRow } from '@/hooks/useSessions'
import { setFields } from '@/lib/coach'
import { parseNum } from '@/lib/session'
import { breakAfterSlash } from '@/lib/text'
import { useExerciseName } from '@/hooks/useExerciseName'
import { PRIMARY } from '@/components/soft/soft'
import { roundSize } from './ask'
import { CardHead, SESSION_CARD } from './CardHead'
import { ExerciseClip } from './Clip'
import { CardAsk } from './ExerciseCard'
import { FullLayer } from './FullLayer'
import { CheckIcon, ClockIcon, PlayIcon } from './icons'
import { LINK, type SetSlot } from './SetFields'
import { ROWS, SetRow } from './SetRow'
import { Stepper } from './Stepper'

/** From how many timed sets on an exercise is intervals: the clock plays them all, and nobody ticks twenty rows. */
const INTERVALS_MIN = 4

/** An exercise that is nothing but a clock: many timed sets that hand over to each other, with no other number to write. */
export const isIntervals = (row: SnapshotRow): boolean =>
  row.prescription.sets.length >= INTERVALS_MIN && row.prescription.sets.every((s) => setFields(row, s).join() === 'time_s')

/** How hard a bout is, 0–1, for the height of its bar. */
function effort({ load, rpe }: SnapshotRow['prescription']['sets'][number]): number {
  const v = load.value
  if (load.kind === 'zone') return (v ?? 2) / 5
  if (['percent_max_hr', 'percent_ftp', 'percent_rm'].includes(load.kind) && v !== undefined) return Math.min(1, v / 100)
  if (load.kind === 'rpe' && v !== undefined) return v / 10
  return rpe !== undefined ? rpe / 10 : 0.6
}

/**
 * Intervals: one exercise the clock plays from start to end. The card says it in one line, draws it, and
 * has one button. What came of it is one row ("Alla 10 varv"), which is also how it is written by hand.
 */
export function IntervalCard({ cardRef, orgId, row, slots, rests, previous, running, onStart, onShowClock, onResult, onMenu }: {
  cardRef?: (el: HTMLLIElement | null) => void
  orgId: string
  row: SnapshotRow
  slots: SetSlot[]
  rests: Array<number | null>
  previous: PreviousSets | null
  /** The clock is on one of its sets, or on the rest between two of them. */
  running: boolean
  /** From the first set that is left. */
  onStart: () => void
  onShowClock: () => void
  /** Say how many were done. */
  onResult: () => void
  onMenu: () => void
}) {
  const exName = useExerciseName()
  const { t } = useTranslation(['sessions', 'workouts'])
  const size = roundSize(row)
  const total = slots.length / size
  const done = Math.floor(slots.filter((s) => s.log && s.log.outcome !== 'skipped').length / size)
  const answered = slots.every((s) => s.log)
  const begun = slots.some((s) => s.log)
  const skipped = answered && done === 0
  const efforts = row.prescription.sets.map(effort)
  const top = Math.max(...efforts)
  const seconds = row.prescription.sets.map((s) => s.time_s ?? 0)

  return (
    <li ref={cardRef} className={SESSION_CARD} data-testid="interval-card" data-complete={answered && !skipped}>
      <CardHead
        title={exName(row.exercise)} done={answered && !skipped} onMenu={onMenu} count={begun && !skipped ? t('sessions:view.count', { done, total }) : null}
        note={row.swapped_from ? <span data-testid="swapped-from">{t('sessions:player.swappedFrom', { name: exName(row.swapped_from) })}</span> : skipped ? t('sessions:coach.skipped') : null}
      />
      <ExerciseClip orgId={orgId} exerciseId={row.exercise_id} />
      <CardAsk row={row} rests={rests} previous={previous} />
      <div className="mx-5 mt-4 flex h-16 items-end gap-[2px]" aria-hidden="true">
        {slots.map((s, i) => (
          <span key={s.key} className={`min-w-0 rounded-[3px] ${s.log && s.log.outcome !== 'skipped' ? 'bg-accent' : efforts[i] >= top - 1e-9 && efforts.some((e) => e < top) ? 'bg-accent/70' : 'bg-accent/30'}`} style={{ flexGrow: Math.max(1, seconds[i]), flexBasis: 0, height: `${Math.round(25 + (efforts[i] / top) * 75)}%` }} />
        ))}
      </div>
      {begun && !running ? (
        <ul className={ROWS}><li><SetRow testId="result-row" label={t('sessions:view.result')} state={skipped ? 'skipped' : 'done'} onOpen={onResult} parts={[{ key: 'result', text: intervalText(done, total, size, t as never) }]} /></li></ul>
      ) : null}
      {!answered ? (
        <div className={`px-5 pb-3 ${begun && !running ? '' : 'pt-5'}`}>
          {running
            ? <button type="button" onClick={onShowClock} className={PRIMARY}><ClockIcon size={20} />{t('sessions:coach.expand')}</button>
            : <button type="button" onClick={onStart} className={PRIMARY} data-testid="interval-start"><PlayIcon size={20} />{begun ? t('sessions:player.resumeClock') : t('sessions:wod.start')}</button>}
          {!running && !begun ? <button type="button" onClick={onResult} className={`mt-1 w-full ${LINK}`}>{t('sessions:view.noClock')}</button> : null}
        </div>
      ) : null}
    </li>
  )
}

/** "Alla 10 varv" · "7 av 10 varv" — sets instead of rounds when nothing repeats. */
export function intervalText(done: number, total: number, size: number, t: (key: string, o?: Record<string, unknown>) => string): string {
  if (done >= total) return t(size > 1 ? 'sessions:view.allRounds' : 'sessions:view.allSets', { count: total })
  return t(size > 1 ? 'sessions:coach.roundsProgress' : 'sessions:coach.setsProgress', { done, total })
}

/** "Hur många varv gjorde du?" alone on the screen: every one of them, until the person says otherwise. */
export function IntervalResult({ row, slots, onSave, onUnlog, onSkip, onClose }: { row: SnapshotRow; slots: SetSlot[]; onSave: (sets: number) => void; onUnlog: () => void; onSkip: () => void; onClose: () => void }) {
  const exName = useExerciseName()
  const { t } = useTranslation('sessions')
  const size = roundSize(row)
  const total = slots.length / size
  const done = Math.floor(slots.filter((s) => s.log && s.log.outcome !== 'skipped').length / size)
  const begun = slots.some((s) => s.log)
  const [count, setCount] = useState(String(done || total))
  const n = Math.min(total, Math.round(parseNum(count) ?? 0))
  const save = () => (n > 0 ? onSave(n * size) : onSkip())
  return (
    <FullLayer label={`${exName(row.exercise)}, ${t('view.result')}`} closeLabel={t('view.closeUnsaved')} onClose={onClose} testId="set-module">
      <form className="flex flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); save() }}>
        <div className="px-1 pt-1">
          <p className="text-[1rem] leading-[1.35] text-muted">{breakAfterSlash(exName(row.exercise))}</p>
          <h2 className="mt-0.5 font-display text-[2.7rem] font-bold leading-[1.05] tracking-[-0.035em] text-ink">{t('view.result')}</h2>
        </div>
        <div className="flex-1 py-5"><Stepper big label={t(size > 1 ? 'wod.roundsDone' : 'view.setsDone')} value={count} onChange={setCount} step={1} max={total} /></div>
        <div className="sticky bottom-0 -mx-4 bg-gradient-to-t from-paper from-75% to-transparent px-4 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-6">
          <button type="submit" className={PRIMARY}><CheckIcon size={22} />{t('coach.save')}</button>
          <div className="flex min-h-[44px] items-center justify-center">
            {begun ? <button type="button" onClick={onUnlog} className={LINK}>{t('view.removeLog')}</button> : null}
          </div>
        </div>
      </form>
    </FullLayer>
  )
}
