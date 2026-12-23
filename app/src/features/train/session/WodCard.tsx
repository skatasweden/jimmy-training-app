import { useTranslation } from 'react-i18next'
import type { BlockResult, CoachBlock, SnapshotRow } from '@/hooks/useSessions'
import { useExerciseImages } from '@/hooks/useExercises'
import { BlockAim, BlockLines, BlockVersions } from '@/components/workout/BlockView'
import { VariantPicker } from '@/components/workout/VariantPicker'
import { PRIMARY } from '@/components/soft/soft'
import { fmtScoreTime, formatDetails, formatTitle, resultLine } from '@/lib/wod'
import { hasPair, useVariant } from '@/lib/variant'
import { resultOfRun, type WodRun } from './coach/wodTimeline'
import { ASK, CardHead, SESSION_CARD } from './CardHead'
import { ClockIcon, PlayIcon } from './icons'
import { LINK } from './SetFields'
import { ROWS, SetRow } from './SetRow'

/**
 * A block with ONE clock around it (for time, AMRAP, EMOM) as one card in the session, always open:
 * what to do, written like a whiteboard, and one button — "Starta klockan". Nobody ticks sets in the
 * middle of a race, so there are none here: the clock counts, and afterwards the result is one row.
 */
export function WodCard({ cardRef, orgId, block, rows, result, run, live, skipped, onStart, onShowClock, onWrite, onReopen, onFilm, onMenu }: {
  cardRef?: (el: HTMLLIElement | null) => void
  orgId: string
  block: CoachBlock
  rows: SnapshotRow[]
  result: BlockResult | null
  /** Its clock: running, or ended with the result still to write. null = not started. */
  run: WodRun | null
  /** Its clock is the one that runs (or is paused). */
  live: boolean
  /** Everything in it was skipped. */
  skipped: boolean
  onStart: () => void
  onShowClock: () => void
  /** Open the result sheet (from the clock, by hand, or to change it). */
  onWrite: () => void
  onReopen: () => void
  onFilm: (row: SnapshotRow) => void
  onMenu: () => void
}) {
  const { t } = useTranslation(['sessions', 'workouts'])
  const variant = useVariant()
  const images = useExerciseImages(orgId).data
  const format = block.format!
  const paired = rows.some((r) => r.prescription.sets.some(hasPair))
  const waiting = !result && !live && run !== null
  const measured = waiting ? resultOfRun(block, run, Date.now()) : null
  const details = formatDetails(format, rows, t as never)

  return (
    <li ref={cardRef} className={SESSION_CARD} data-testid="wod-card" data-complete={!!result}>
      <CardHead title={formatTitle(format, rows, t as never)} count={result ? t('sessions:coach.done') : null} done={!!result} onMenu={onMenu} note={skipped && !result ? t('sessions:coach.skipped') : null} />
      <div className="px-5">
        {details ? <p className={ASK}>{details}</p> : null}
        <p className={`text-[0.97rem] leading-[1.5] text-ink ${details ? 'mt-1' : ''}`}>{t(`workouts:wod.explain.${format.format}`)}</p>
        <div className="mt-2">
          <BlockLines
            rows={rows} variant={variant} onOpen={onFilm}
            picture={(r) => (images?.[r.exercise_id] ? <img src={images[r.exercise_id]} alt="" loading="lazy" decoding="async" className="h-[55px] w-[44px] shrink-0 rounded-chip bg-paper-2 object-cover" /> : null)}
          />
        </div>
        {paired ? <VariantPicker className="mt-3" /> : null}
        <div className="mt-2"><BlockAim format={format} /></div>
      </div>
      {result ? (
        <ul className={ROWS}><li><SetRow testId="wod-score" label={t('sessions:view.result')} state="done" onOpen={onWrite} parts={[{ key: 'score', text: resultLine(format, rows, result, t as never) }]} /></li></ul>
      ) : (
        <div className="px-5 pb-3 pt-4">
          {live ? (
            <button type="button" onClick={onShowClock} className={PRIMARY}><ClockIcon size={20} />{t('sessions:coach.expand')}</button>
          ) : waiting ? (
            <>
              <button type="button" onClick={onWrite} className={PRIMARY}>{t('sessions:wod.write')}{measured?.time_s ? ` · ${fmtScoreTime(measured.time_s)}` : ''}</button>
              <div className="mt-1 flex flex-wrap items-center justify-center">
                <button type="button" onClick={onReopen} className={LINK}>{t('sessions:wod.reopen')}</button>
                <button type="button" onClick={onStart} className={LINK}>{t('sessions:view.restartClock')}</button>
              </div>
            </>
          ) : (
            <>
              <button type="button" onClick={onStart} className={PRIMARY} data-testid="wod-start"><PlayIcon size={20} />{t('sessions:wod.start')}</button>
              <button type="button" onClick={onWrite} className={`mt-1 w-full ${LINK}`}>{t('sessions:view.noClock')}</button>
            </>
          )}
        </div>
      )}
      {/* under the button: on a phone the start must not end up below the screen */}
      {format.versions?.length ? <div className="px-5 pb-5"><BlockVersions format={format} /></div> : null}
    </li>
  )
}
