import { useTranslation } from 'react-i18next'
import type { ActualSetInput, CoachStep, PreviousSets, SetLog, SnapshotRow } from '@/hooks/useSessions'
import type { SetTarget } from '@/hooks/useWorkouts'
import { FIELD_STEP, formatNumber, guideChips, kgBasis, levelWord, previousText, setFields, startingValues, type SetField } from '@/lib/coach'
import { parseNum } from '@/lib/session'
import { hasPair, useVariant, type Variant } from '@/lib/variant'
import { FACT } from '@/components/soft/soft'
import { ZoneBars } from '@/components/ui/ZoneBars'
import { VariantPicker } from '@/components/workout/VariantPicker'
import { Stepper } from './Stepper'

/**
 * What the cards of the session share about one set: how it is addressed (SetSlot), the numbers it is
 * logged with, and the steppers they are changed on. Used by ExerciseCard and SupersetCard.
 */

/** One set of a row as the card shows it: planned and / or logged. `step` is how it is run — its step in the coach script; an added set has one like the last planned (null only when the row plans no sets at all). */
export interface SetSlot {
  key: string
  position: number
  setNumber: number
  planned: SetTarget | null
  log: SetLog | null
  step: CoachStep | null
}

/** The numbers of a set as they stand on its steppers ('' = nobody has given it). */
export type SetValues = Record<SetField, string>

/** A text action under the big button: quiet words, still a 44px target. */
export const LINK = 'min-h-[44px] whitespace-nowrap px-2 text-[0.92rem] text-muted underline decoration-line underline-offset-4 [touch-action:manipulation]'

const FIELD_MAX: Record<SetField, number> = { reps: 999, weight_kg: 1000, time_s: 36_000, distance_m: 1_000_000, calories: 9_999 }

/** What the steppers of a set start on (lib/coach.ts startingValues), as text. */
export function startValues(row: SnapshotRow, slot: SetSlot, logs: SetLog[], variant: Variant | null, locale: string): SetValues {
  const start = startingValues(row, slot.setNumber, logs, slot.step?.guide?.kg ?? null, variant)
  const text = (f: SetField) => { const n = start[f]; return n === null || n === undefined ? '' : formatNumber(n, locale) }
  return { reps: text('reps'), weight_kg: text('weight_kg'), time_s: text('time_s'), distance_m: text('distance_m'), calories: text('calories') }
}

/** What a set is logged with: the values of its own fields. */
export const readValues = (row: SnapshotRow, slot: SetSlot, values: SetValues): ActualSetInput => Object.fromEntries(setFields(row, slot.planned).map((f) => [f, parseNum(values[f])]))

/**
 * What is typed for a set holds as long as this stays the same: the set, its exercise, whether it is
 * done, and the kilos of its guide (a top set that was just logged is a new starting weight for the
 * back-off sets). Not the log's id: the server's answer must not empty what is being typed.
 */
export const editKey = (row: SnapshotRow, slot: SetSlot, variant: Variant | null): string =>
  `${slot.key}:${row.exercise_id}:${!slot.log ? 'new' : slot.log.outcome === 'skipped' ? 'skipped' : 'done'}:${slot.step?.guide?.kg ?? ''}:${slot.planned && hasPair(slot.planned) ? variant ?? '' : ''}`

/** The person's own numbers for the set, then a stepper for each value it is logged with. */
export function SetFields({ row, slot, values, onChange }: { row: SnapshotRow; slot: SetSlot; values: SetValues; onChange: (field: SetField, value: string) => void }) {
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  const guide = slot.step?.guide ?? null
  const level = levelWord(guide, t)
  const chips = guideChips(slot.step, t, i18n.language)
  const basis = kgBasis(guide, t, i18n.language)
  return (
    <>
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
        {setFields(row, slot.planned).map((f) => (
          <Stepper key={f} label={t(`sessions:coach.field.${f}`)} value={values[f]} onChange={(v) => onChange(f, v)} step={f === 'distance_m' && (slot.planned?.distance_m ?? 1000) < 200 ? 10 : FIELD_STEP[f]} max={FIELD_MAX[f]} decimal={f === 'weight_kg'} />
        ))}
      </div>
    </>
  )
}

/** What was done the last time the exercise was logged, in one quiet line; nothing when it never was. */
export function PreviousLine({ previous }: { previous: PreviousSets | null }) {
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  const sets = previousText(previous, t, i18n.language)
  if (!sets || !previous) return null
  return (
    <p className="mb-2 px-2 text-[0.88rem] leading-[1.4] tabular-nums text-muted" data-testid="previous-line">
      {/* the Swedish short month ends in a full stop ("23 nov.") — not before the colon */}
      {t('sessions:coach.previous', { date: new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short' }).format(new Date(previous.date)).replace(/\.$/, ''), sets })}
    </p>
  )
}
