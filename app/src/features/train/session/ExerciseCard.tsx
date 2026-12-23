import { useTranslation } from 'react-i18next'
import type { PreviousSets, SetLog, SnapshotRow } from '@/hooks/useSessions'
import { askText, comingText, loggedText, nameReps } from '@/lib/coach'
import { setForVariant, useVariant } from '@/lib/variant'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useOwnText } from '@/hooks/useOwnText'
import { cardAsk } from './ask'
import { ASK, CardHead, SESSION_CARD } from './CardHead'
import { ExerciseClip } from './Clip'
import { PreviousLine, type SetSlot } from './SetFields'
import { RestRow, type Rests } from './RestRow'
import { ROWS, SetRow } from './SetRow'

/**
 * One exercise of the session. It is always open and never changes shape: the name, the film, what to
 * do, what the maker wrote, the last time, and one row per set with the rest after it. A row is tapped to
 * log that set alone (SetModule), a rest to start it (RestRow); everything rare about the exercise is in the menu at the top right.
 */
export function ExerciseCard({ cardRef, orgId, row, slots, rests, breaks, logs, previous, clockStep, onOpen, onMenu }: {
  cardRef?: (el: HTMLLIElement | null) => void
  orgId: string
  row: SnapshotRow
  slots: SetSlot[]
  /** The rest that is played after each planned set (lib/superset.ts playedRests), for the ask. */
  rests: Array<number | null>
  /** The rests under the rows. */
  breaks: Rests
  logs: SetLog[]
  /** The sets of the latest completed session that logged this exercise (null = never logged before). */
  previous: PreviousSets | null
  /** The set a work clock is running for, by its key (null = none). */
  clockStep: string | null
  onOpen: (key: string) => void
  onMenu: () => void
}) {
  const exName = useExerciseName()
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  const variant = useVariant()
  const answered = slots.filter((s) => s.log).length
  const skipped = slots.length > 0 && slots.every((s) => s.log?.outcome === 'skipped')
  // every set answered and something actually done — an exercise skipped as a whole never shows the check
  const complete = slots.length > 0 && answered === slots.length && !skipped

  /** What a set came to, or the numbers its module starts on: the person's own kilos, the last set's when it was changed. */
  const words = (s: SetSlot) => (s.log && s.log.outcome !== 'skipped' && nameReps(loggedText(s.log, t, i18n.language), s.log.reps, t))
    || (s.planned && s.step ? comingText(row, s.step, logs, variant, t) : askText(s.planned ? setForVariant(s.planned, variant) : null, t)) || t('sessions:coach.extraSet')

  return (
    <li ref={cardRef} className={SESSION_CARD} data-testid="exercise-card" data-complete={complete}>
      <CardHead
        title={exName(row.exercise)} done={complete} onMenu={onMenu}
        count={skipped ? null : t('sessions:view.count', { done: answered, total: slots.length })}
        note={row.swapped_from ? <span data-testid="swapped-from">{t('sessions:player.swappedFrom', { name: exName(row.swapped_from) })}</span> : null}
      />
      <ExerciseClip orgId={orgId} exerciseId={row.exercise_id} />
      {/* a rest stands under its set, where it is started — the ask says it only when there is none ("utan vila") */}
      <CardAsk row={row} rests={rests.some((r) => r) ? [] : rests} previous={previous} />
      <ul className={ROWS}>
        {slots.map((s) => (
          <li key={s.key}>
            <SetRow
              label={t('sessions:coach.setN', { n: s.setNumber })} onOpen={() => onOpen(s.key)}
              state={s.log ? (s.log.outcome === 'skipped' ? 'skipped' : 'done') : s.key === clockStep ? 'running' : 'open'}
              parts={[{ key: s.key, text: words(s) }]}
            />
            <RestRow step={s.step} rests={breaks} />
          </li>
        ))}
      </ul>
    </li>
  )
}

/** Under the film (or straight under the name, when there is none): what to do in the large, the rest of the plan and the maker's words small, then the last time. */
export function CardAsk({ row, rests, previous }: { row: SnapshotRow; rests: Array<number | null>; previous: PreviousSets | null }) {
  const own = useOwnText()
  const { t } = useTranslation(['sessions', 'workouts'])
  const { what, how } = cardAsk(row, t, useVariant(), rests)
  return (
    <div className="px-5 [:is(video,img)+&]:pt-4" data-testid="card-ask">
      {what ? <p className={ASK}>{what}</p> : null}
      {how ? <p className="mt-1 text-[0.95rem] leading-[1.4] tabular-nums text-muted first-letter:uppercase">{how}</p> : null}
      {row.prescription.notes ? <p className="mt-2 whitespace-pre-line text-[0.97rem] leading-[1.5] text-ink">{own.text(row.prescription.notes, row.prescription.notes_translations)}</p> : null}
      <PreviousLine previous={previous} />
    </div>
  )
}
