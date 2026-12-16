import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { apiErrorText } from '@/lib/api-errors'
import { formatClock, formatNumber } from '@/lib/coach'
import { localDay } from '@/lib/day'
import { parseNum } from '@/lib/session'
import {
  METRIC_RANGE, ONE_RM_REPS_MAX, useDeleteExerciseMax, useSetExerciseMax, useSetMetric,
  type ExerciseAbility, type ExerciseMaxInput, type MetricValue, type PersonMetric,
} from '@/hooks/useAbilities'
import { Input } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'
import { Segmented } from '@/components/ui/Segmented'
import { Sheet } from '@/components/ui/Sheet'
import { PRIMARY, QUIET } from '@/components/soft/soft'
import { ExercisePicker } from '@/features/coach/workouts/ExercisePicker'
import { parsePace, shown } from '@/features/coach/abilities/AbilitiesPage'
import { useExerciseName } from '@/hooks/useExerciseName'

/**
 * The phone's edit sheets for "Förmåga" (spec `docs/superpowers/specs/2026-11-27-phone-abilities-edit-design.md`):
 * one sheet per metric, one per exercise max, and "Lägg till max" (search the shared list, then the
 * same form). Every save carries the day it was measured — the "Mätdag" field, today's local day
 * unless changed, never a day in the future — so the ability history dates it right; Spara with
 * nothing changed sends nothing, so a stored day is never moved to today by a look. Nothing is
 * calculated here: a max from a set is worked out by the server. No field takes the focus when a
 * sheet opens (THE Sheet gives it to its close button and back to the row on close).
 */

export const BIG = '!py-3 font-display !text-[1.5rem]'
const LABEL = 'mb-2 block text-[0.95rem] font-medium text-ink'

export function SheetField({ label, htmlFor, hint, error, children }: { label: string; htmlFor: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className={LABEL}>{label}</label>
      {children}
      {error ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{error}</p> : hint ? <p className="mt-2 text-[0.85rem] text-muted">{hint}</p> : null}
    </div>
  )
}

/** The "Mätdag" field: a date, today unless changed; the check says whether it can be sent. */
export function useMeasuredOn() {
  const [day, setDayState] = useState(localDay())
  /** The person changed the day — a change of its own, sent even when the value is the same. */
  const [touched, setTouched] = useState(false)
  const setDay = (v: string) => { setDayState(v); setTouched(true) }
  /** The day to send, or null when it is after today (an empty field means today). */
  const checked = (): string | null => {
    const today = localDay()
    const d = day.trim() || today
    return d > today ? null : d
  }
  return { day, setDay, checked, touched }
}

export function MeasuredOnField({ id, value, onChange, error }: { id: string; value: string; onChange: (v: string) => void; error?: string | null }) {
  const { t } = useTranslation('abilities')
  return (
    <SheetField label={t('phone.measuredOn')} htmlFor={id} hint={t('phone.measuredOnHint')} error={error}>
      <Input id={id} type="date" max={localDay()} value={value} onChange={(e) => onChange(e.target.value)} invalid={!!error} className="min-h-[48px]" />
    </SheetField>
  )
}

function Actions({ pending, removing, onRemove }: { pending: boolean; removing: boolean; onRemove: (() => void) | null }) {
  const { t } = useTranslation(['abilities', 'common'])
  return (
    <div className="space-y-2 pt-1">
      <button type="submit" className={PRIMARY} disabled={pending}>{pending ? t('common:actions.saving') : t('common:actions.save')}</button>
      {onRemove ? <button type="button" className={`${QUIET} w-full`} disabled={removing} onClick={onRemove}>{t('abilities:form.remove')}</button> : null}
    </div>
  )
}

/** One metric: its number (a pace as 4:10), the day it was measured, Spara / Ta bort. */
export function MetricSheet({ orgId, metric, current, onClose }: { orgId: string; metric: PersonMetric; current: MetricValue | null; onClose: () => void }) {
  const { t, i18n } = useTranslation(['abilities', 'common'])
  const save = useSetMetric(orgId)
  const [raw, setRawState] = useState(shown(metric, current?.value, i18n.language))
  const [dirty, setDirty] = useState(false)
  const setRaw = (v: string) => { setRawState(v); setDirty(true) }
  const measured = useMeasuredOn()
  const [error, setError] = useState<{ on: 'value' | 'day' | 'save'; text: string } | null>(null)
  const isPace = metric === 'threshold_pace_s_per_km'
  const range = METRIC_RANGE[metric]
  const id = `phone-ability-${metric}`

  async function submit(e: FormEvent) {
    e.preventDefault()
    // nothing changed: nothing to write (a re-save would move the stored day to today)
    if (current && !dirty && !measured.touched) return onClose()
    const value = isPace ? parsePace(raw) : parseNum(raw)
    if (value === null || value < range.min || value > range.max) {
      return setError({ on: 'value', text: isPace ? t('abilities:phone.errors.pace', { min: formatClock(range.min), max: formatClock(range.max) }) : t('abilities:metrics.errors.range', range) })
    }
    const measuredOn = measured.checked()
    if (!measuredOn) return setError({ on: 'day', text: t('abilities:phone.errors.future') })
    setError(null)
    try {
      await save.mutateAsync({ metric, value, measuredOn })
      onClose()
    } catch (err) { setError({ on: 'save', text: apiErrorText(err) }) }
  }

  async function remove() {
    setError(null)
    try {
      await save.mutateAsync({ metric, value: null })
      onClose()
    } catch (err) { setError({ on: 'save', text: apiErrorText(err) }) }
  }

  const label = t(`abilities:metrics.${metric}.label`)
  return (
    <Sheet label={label} closeLabel={t('common:actions.close')} onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-5 pt-4" data-testid="metric-sheet">
        <SheetField label={label} htmlFor={id} hint={t(`abilities:metrics.${metric}.hint`)} error={error?.on === 'value' ? error.text : null}>
          {isPace
            // decimal, not numeric: a phone's numeric keypad has no ":" or ",", the decimal one has the locale's separator
            ? <Input id={id} inputMode="decimal" autoComplete="off" placeholder="4,10" maxLength={6} value={raw} onChange={(e) => setRaw(e.target.value)} invalid={error?.on === 'value'} className={`tabular-nums ${BIG}`} />
            : <NumberInput id={id} mode={metric === 'vo2max' || metric === 'body_weight_kg' ? 'decimal' : 'numeric'} maxLength={6} value={raw} onChange={(e) => setRaw(e.target.value)} invalid={error?.on === 'value'} className={BIG} />}
        </SheetField>
        <MeasuredOnField id={`${id}-day`} value={measured.day} onChange={measured.setDay} error={error?.on === 'day' ? error.text : null} />
        {error?.on === 'save' ? <p role="alert" className="text-[0.85rem] text-danger">{error.text}</p> : null}
        <Actions pending={save.isPending} removing={save.isPending} onRemove={current ? () => void remove() : null} />
      </form>
    </Sheet>
  )
}

type MaxMode = 'max' | 'set'

/** The form of one exercise max: the max itself, or a heavy set (kilos × reps) the server turns into one. */
function MaxForm({ orgId, exerciseId, entered, focusFirst, onDone }: { orgId: string; exerciseId: string; entered: ExerciseAbility['entered']; focusFirst: boolean; onDone: () => void }) {
  const { t, i18n } = useTranslation(['abilities', 'common'])
  const save = useSetExerciseMax(orgId)
  const remove = useDeleteExerciseMax(orgId)
  const [mode, setMode] = useState<MaxMode>(entered?.basis ? 'set' : 'max')
  const [oneRm, setOneRm] = useState(entered ? formatNumber(entered.one_rm_kg, i18n.language) : '')
  const [weight, setWeight] = useState(entered?.basis ? formatNumber(entered.basis.weight_kg, i18n.language) : '')
  const [reps, setReps] = useState(entered?.basis ? String(entered.basis.reps) : '')
  // the phone has no formula choice: a max entered on the computer keeps its formula, a new one is Epley
  const formula = entered?.basis?.formula ?? 'epley'
  const measured = useMeasuredOn()
  const [error, setError] = useState<{ on: 'value' | 'day' | 'save'; text: string } | null>(null)
  /** A field or the mode was changed — and, after a mode switch, its first field takes the focus. */
  const [dirty, setDirty] = useState(false)
  const edit = (set: (v: string) => void) => (v: string) => { set(v); setDirty(true); setError(null) }
  const limit = METRIC_RANGE.one_rm_kg
  const id = (s: string) => `phone-max-${exerciseId}-${s}`

  function input(): ExerciseMaxInput | null {
    if (mode === 'max') {
      const v = parseNum(oneRm)
      return v !== null && v >= limit.min && v <= limit.max ? { one_rm_kg: v } : null
    }
    const w = parseNum(weight)
    const r = parseNum(reps)
    return w !== null && w >= limit.min && w <= limit.max && r !== null && Number.isInteger(r) && r >= 1 && r <= ONE_RM_REPS_MAX ? { from_set: { weight_kg: w, reps: r, formula } } : null
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    // nothing changed: nothing to write (a re-save would move the stored day to today)
    if (entered && !dirty && !measured.touched) return onDone()
    const body = input()
    if (!body) return setError({ on: 'value', text: t(mode === 'max' ? 'abilities:form.errors.max' : 'abilities:form.errors.set', { ...limit, reps: ONE_RM_REPS_MAX }) })
    const measuredOn = measured.checked()
    if (!measuredOn) return setError({ on: 'day', text: t('abilities:phone.errors.future') })
    setError(null)
    try {
      await save.mutateAsync({ exerciseId, input: body, measuredOn })
      onDone()
    } catch (err) { setError({ on: 'save', text: apiErrorText(err) }) }
  }

  async function onRemove() {
    setError(null)
    try {
      await remove.mutateAsync(exerciseId)
      onDone()
    } catch (err) { setError({ on: 'save', text: apiErrorText(err) }) }
  }

  const valueError = error?.on === 'value' ? error.text : null
  return (
    <form onSubmit={submit} noValidate className="space-y-5 pt-4" data-testid="max-sheet-form">
      <Segmented<MaxMode> size="lg" options={['max', 'set']} value={mode} onChange={(m) => { setMode(m); setDirty(true); setError(null) }} label={t('abilities:form.mode.label')} render={(m) => t(`abilities:form.mode.${m}`)} />
      {mode === 'max' ? (
        <SheetField label={t('abilities:form.oneRm')} htmlFor={id('one')} error={valueError}>
          <NumberInput id={id('one')} autoFocus={focusFirst || dirty} mode="decimal" maxLength={7} value={oneRm} onChange={(e) => edit(setOneRm)(e.target.value)} invalid={!!valueError} className={BIG} />
        </SheetField>
      ) : (
        <div>
          <div className="grid grid-cols-2 gap-3">
            <SheetField label={t('abilities:form.weight')} htmlFor={id('weight')}>
              <NumberInput id={id('weight')} autoFocus={focusFirst || dirty} mode="decimal" maxLength={7} value={weight} onChange={(e) => edit(setWeight)(e.target.value)} invalid={!!valueError} className={BIG} />
            </SheetField>
            <SheetField label={t('abilities:form.reps', { max: ONE_RM_REPS_MAX })} htmlFor={id('reps')}>
              <NumberInput id={id('reps')} mode="numeric" maxLength={2} value={reps} onChange={(e) => edit(setReps)(e.target.value)} invalid={!!valueError} className={BIG} />
            </SheetField>
          </div>
          {valueError ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{valueError}</p> : <p className="mt-2 text-[0.85rem] text-muted">{t('abilities:phone.fromSetHint', { formula: t(`abilities:formula.${formula}`) })}</p>}
        </div>
      )}
      <MeasuredOnField id={id('day')} value={measured.day} onChange={measured.setDay} error={error?.on === 'day' ? error.text : null} />
      {error?.on === 'save' ? <p role="alert" className="text-[0.85rem] text-danger">{error.text}</p> : null}
      <Actions pending={save.isPending} removing={remove.isPending} onRemove={entered ? () => void onRemove() : null} />
    </form>
  )
}

/**
 * The max of one exercise. `start` null = "Lägg till max": the sheet searches the shared list first;
 * picking an exercise that is already listed opens it with its max (`listed`).
 */
export function MaxSheet({ orgId, start, listed, onClose }: {
  orgId: string
  start: { exercise: { id: string; name: string }; entered: ExerciseAbility['entered'] } | null
  listed: ExerciseAbility[]
  onClose: () => void
}) {
  const exName = useExerciseName()
  const { t } = useTranslation(['abilities', 'common'])
  const [picked, setPicked] = useState(start)
  /** Picked in the search here: the sheet is already open, so its first field may take the focus. */
  const [pickedHere, setPickedHere] = useState(false)
  return (
    <Sheet label={picked ? exName(picked.exercise) : t('abilities:strength.add')} closeLabel={t('common:actions.close')} onClose={onClose}>
      {picked ? <MaxForm key={picked.exercise.id} orgId={orgId} exerciseId={picked.exercise.id} entered={picked.entered} focusFirst={pickedHere} onDone={onClose} /> : (
        <div className="pt-4">
          <ExercisePicker
            orgId={orgId} onClose={onClose} autoFocus={false}
            onPick={(ex) => { setPickedHere(true); setPicked({ exercise: { id: ex.id, name: ex.name }, entered: listed.find((e) => e.exercise.id === ex.id)?.entered ?? null }) }}
          />
        </div>
      )}
    </Sheet>
  )
}
