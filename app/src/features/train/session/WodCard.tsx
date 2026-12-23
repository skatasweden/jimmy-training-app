import { useTranslation } from 'react-i18next'
import type { BlockResult, CoachBlock, SnapshotRow } from '@/hooks/useSessions'
import { BlockAim, BlockLines, BlockVersions } from '@/components/workout/BlockView'
import { VariantPicker } from '@/components/workout/VariantPicker'
import { PRIMARY, QUIET_SMALL } from '@/components/soft/soft'
import { useExerciseName } from '@/hooks/useExerciseName'
import { fmtScoreTime, formatDetails, formatTitle, resultLine } from '@/lib/wod'
import { hasPair, useVariant } from '@/lib/variant'
import { resultOfRun, type WodRun } from './coach/wodTimeline'
import { CheckIcon, ClockIcon, PlayIcon } from './icons'

const LINK = 'min-h-[44px] px-2 text-[0.92rem] text-muted underline decoration-line underline-offset-4 [touch-action:manipulation]'

/**
 * A block with ONE clock around it (for time, AMRAP, EMOM) as one card in the session: what to do,
 * written like a whiteboard, and one button — "Starta klockan". Nobody ticks sets in the middle of
 * a race, so there are none here: the clock counts, and afterwards the card holds the result.
 */
export function WodCard({ cardRef, block, rows, result, run, live, skipped, open, onPick, onStart, onShowClock, onWrite, onReopen, onRemove, onSkip, onTechnique }: {
  cardRef?: (el: HTMLLIElement | null) => void
  block: CoachBlock
  rows: SnapshotRow[]
  result: BlockResult | null
  /** Its clock: running, or ended with the result still to write. null = not started. */
  run: WodRun | null
  /** Its clock is the one that runs (or is paused). */
  live: boolean
  /** Everything in it was skipped. */
  skipped: boolean
  open: boolean
  onPick: () => void
  onStart: () => void
  onShowClock: () => void
  /** Open the result sheet (from the clock, by hand, or to change it). */
  onWrite: () => void
  onReopen: () => void
  onRemove: () => void
  onSkip: () => void
  onTechnique: (row: SnapshotRow) => void
}) {
  const exName = useExerciseName()
  const { t } = useTranslation(['sessions', 'workouts'])
  const variant = useVariant()
  const format = block.format!
  const paired = rows.some((r) => r.prescription.sets.some(hasPair))
  const score = result ? resultLine(format, rows, result, t as never) : null
  const waiting = !result && !live && run !== null
  const measured = waiting ? resultOfRun(block, run, Date.now()) : null

  return (
    <li ref={cardRef} className={`scroll-mt-24 rounded-card bg-surface shadow-card transition-shadow duration-300 ${open ? 'ring-1 ring-accent/15' : ''}`} data-testid="wod-card" data-open={open} data-complete={!!result}>
      <button type="button" onClick={onPick} aria-expanded={open} className="flex w-full items-center gap-4 p-4 text-left [touch-action:manipulation]">
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${result ? 'bg-accent text-paper' : open ? 'bg-accent-tint text-accent' : 'bg-paper-2 text-muted'}`}>
          {result ? <CheckIcon size={22} className="animate-pop" /> : <ClockIcon size={22} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-[1.2rem] font-semibold leading-[1.2] text-ink">{formatTitle(format, rows, t as never)}</span>
          {score
            ? <span className="mt-1 block text-[1rem] font-semibold tabular-nums text-accent" data-testid="wod-score">{score}</span>
            : <span className={`mt-1 block text-[0.9rem] leading-[1.35] text-muted ${open ? '' : 'line-clamp-2'}`}>{open ? formatDetails(format, rows, t as never) : rows.map((r) => exName(r.exercise)).join(' · ')}</span>}
          {skipped && !result ? <span className="mt-1 block text-[0.85rem] text-faint">{t('sessions:coach.skipped')}</span> : null}
        </span>
      </button>

      {open ? (
        <div className="animate-rise space-y-3 px-4 pb-4">
          {!result ? <p className="text-[0.92rem] leading-[1.5] text-muted">{t(`workouts:wod.explain.${format.format}`)}</p> : null}
          <div className="rounded-control bg-paper px-4 py-2.5">
            <BlockLines rows={rows} variant={variant} onOpen={onTechnique} />
          </div>
          {paired ? <VariantPicker /> : null}
          <BlockAim format={format} />
          {result ? (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={onWrite} className={QUIET_SMALL}>{t('sessions:wod.edit')}</button>
              <button type="button" onClick={onRemove} className={LINK}>{t('sessions:wod.remove')}</button>
            </div>
          ) : live ? (
            <button type="button" onClick={onShowClock} className={PRIMARY}><ClockIcon size={20} />{t('sessions:coach.expand')}</button>
          ) : waiting ? (
            <div>
              <button type="button" onClick={onWrite} className={PRIMARY}>{t('sessions:wod.write')}{measured?.time_s ? ` · ${fmtScoreTime(measured.time_s)}` : ''}</button>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2">
                <button type="button" onClick={onReopen} className={LINK}>{t('sessions:wod.reopen')}</button>
                <button type="button" onClick={onStart} className={LINK}>{t('sessions:wod.restart')}</button>
              </div>
            </div>
          ) : (
            <div>
              <button type="button" onClick={onStart} className={PRIMARY} data-testid="wod-start"><PlayIcon size={20} />{t('sessions:wod.start')}</button>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2">
                <button type="button" onClick={onWrite} className={LINK}>{t('sessions:wod.noClock')}</button>
                {!skipped ? <button type="button" onClick={onSkip} className={LINK}>{t('sessions:wod.skip')}</button> : null}
              </div>
            </div>
          )}
          {/* under the button: on a phone the start must not end up below the bar */}
          <BlockVersions format={format} />
        </div>
      ) : null}
    </li>
  )
}
