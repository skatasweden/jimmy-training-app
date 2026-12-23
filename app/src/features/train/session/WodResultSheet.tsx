import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BlockResult, CoachBlock, CoachStep, SnapshotRow } from '@/hooks/useSessions'
import type { SetTarget, VersionLevel } from '@/hooks/useWorkouts'
import { Pills } from '@/components/ui/Pills'
import { Sheet } from '@/components/ui/Sheet'
import { VariantPicker } from '@/components/workout/VariantPicker'
import { PRIMARY } from '@/components/soft/soft'
import { useExerciseName } from '@/hooks/useExerciseName'
import { formatNumber } from '@/lib/coach'
import { parseNum } from '@/lib/session'
import { formatLine, maxKindOf, scoredByAmount } from '@/lib/wod'
import { hasPair, setForVariant, useVariant, type Variant } from '@/lib/variant'
import { CheckIcon } from './icons'
import { Stepper } from './Stepper'

const LINK = 'min-h-[44px] w-full text-center text-[0.95rem] text-muted underline decoration-line underline-offset-4 [touch-action:manipulation]'
const BOX = 'h-[52px] w-full min-w-0 rounded-control border-0 bg-surface text-center font-display text-[1.5rem] font-medium tabular-nums text-ink shadow-card outline-none placeholder:text-faint focus:ring-2 focus:ring-accent/40'

/** One number per set of a row (or one for them all): the kilos used, or what "as many as possible" came to. */
interface RowField { position: number; kind: 'kg' | NonNullable<SetTarget['max']>; planned: Array<number | null> }

/** Kilos are asked for when the exercise is loaded (never for a set written as bodyweight); one box when every set asks for the same, else one per set. */
function kgField(row: SnapshotRow, steps: readonly CoachStep[], variant: Variant | null): RowField | null {
  const sets = row.prescription.sets
  const loaded = (row.exercise.load_type === 'weight' && !sets.every((s) => s.load.kind === 'bodyweight')) || sets.some((s) => ['kg', 'percent_rm', 'percent_top_set'].includes(s.load.kind))
  if (!loaded) return null
  const planned = sets.map((raw, i) => {
    const s = setForVariant(raw, variant)
    if (s.load.kind === 'kg' && s.load.value !== undefined) return s.women?.kg !== undefined ? null : s.load.value
    return steps.find((st) => st.position === row.position && st.set_number === i + 1)?.guide?.kg ?? null
  })
  return { position: row.position, kind: 'kg', planned: planned.every((n) => n === planned[0]) ? planned.slice(0, 1) : planned }
}

/** What an open set came to: one box per time it is done (every window of an AMRAP goes through it once). */
function amountField(row: SnapshotRow, block: CoachBlock): RowField | null {
  const kind = maxKindOf(row.prescription)
  if (!kind) return null
  const times = block.format?.format === 'amrap' ? row.prescription.sets.length * (block.format.windows ?? 1) : row.prescription.sets.length
  return { position: row.position, kind, planned: Array.from({ length: times }, () => null) }
}

const keyOf = (f: RowField, i: number) => `${f.kind === 'kg' ? 'kg' : 'n'}:${f.position}:${i}`
const valueAt = (v: number | Array<number | null> | undefined, i: number): number | null => (Array.isArray(v) ? v[i] ?? null : v ?? null)

/**
 * "Ditt resultat" — what a block came to, in as few taps as possible: the clock has already filled
 * in the time and the rounds, so the person adds only what it cannot know (the reps into the next
 * round, other kilos than the plan's, the calories). Saving writes the score; the server turns it
 * into the sets it stands for.
 */
export function WodResultSheet({ block, steps, rows, initial, editing, pending, onSave, onSkip, onClose }: {
  block: CoachBlock
  steps: CoachStep[]
  rows: SnapshotRow[]
  /** From the clock, or the saved result when it is changed. */
  initial: BlockResult
  editing: boolean
  pending: boolean
  onSave: (result: BlockResult) => void
  /** Leave the block without a result (not offered when a saved one is changed). */
  onSkip: () => void
  onClose: () => void
}) {
  const exName = useExerciseName()
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  const format = block.format!
  const variant = useVariant()
  const planned = block.rounds
  const race = format.format === 'for_time'
  const amrap = format.format === 'amrap'
  const byAmount = scoredByAmount(format, rows)
  /** An AMRAP that is nothing but "as many as possible", or goes through its parts once before it: there are no rounds to count. */
  const amountOnly = byAmount && (planned === null || planned <= 1)
  const windows = amrap && !amountOnly ? format.windows ?? 1 : 1

  const num = (n: number | null | undefined) => (n === null || n === undefined ? '' : formatNumber(n, i18n.language))
  const [min, setMin] = useState(initial.time_s ? String(Math.floor(initial.time_s / 60)) : '')
  const [sec, setSec] = useState(initial.time_s ? String(initial.time_s % 60).padStart(2, '0') : '')
  const [capped, setCapped] = useState(!!initial.capped)
  const [scores, setScores] = useState<Array<{ rounds: string; reps: string }>>(() => Array.from({ length: windows }, (_, i) => {
    const w = initial.windows?.[i]
    const fallback = i === 0 && !initial.windows ? { rounds: initial.rounds ?? (amrap || race ? 0 : planned ?? 0), reps: initial.reps ?? 0 } : { rounds: 0, reps: 0 }
    return { rounds: num((w ?? fallback).rounds), reps: num((w ?? fallback).reps) }
  }))
  const [level, setLevel] = useState<VersionLevel | 'written'>(initial.level ?? 'written')
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [missing, setMissing] = useState(false)

  const kgFields = rows.map((r) => kgField(r, steps, variant)).filter((f): f is RowField => !!f)
  const amountFields = rows.map((r) => amountField(r, block)).filter((f): f is RowField => !!f)
  const saved = (f: RowField, i: number) => valueAt((f.kind === 'kg' ? initial.weights : initial.amounts)?.[String(f.position)], i)
  // typed by hand, else what was saved, else the plan (the person's own number of a pair)
  const shown = (f: RowField, i: number) => typed[keyOf(f, i)] ?? num(saved(f, i) ?? f.planned[i])
  const paired = rows.some((r) => r.prescription.sets.some(hasPair))
  const levels: Array<VersionLevel | 'written'> = ['written', ...(format.versions ?? []).map((v) => v.level)]
  const time = (parseNum(min) ?? 0) * 60 + (parseNum(sec) ?? 0)

  /** One number for the whole row when every box says the same, else one per set; undefined when it is the plan. */
  function answer(fields: RowField[]): Record<string, number | Array<number | null>> | undefined {
    const out: Record<string, number | Array<number | null>> = {}
    for (const f of fields) {
      const values = f.planned.map((_, i) => parseNum(shown(f, i)))
      if (values.every((n) => n === null)) continue
      if (f.kind === 'kg' && values.every((n, i) => n === f.planned[i])) continue
      const whole = f.kind === 'kg' ? values : values.map((n) => (n === null ? null : Math.round(n)))
      out[String(f.position)] = whole.length === 1 ? whole[0]! : whole
    }
    return Object.keys(out).length > 0 ? out : undefined
  }

  function save() {
    const whole = (s: string) => Math.max(0, Math.round(parseNum(s) ?? 0))
    const first = scores[0]
    const result: BlockResult = {}
    if (race) {
      if (time < 1 && !(capped && format.time_cap_s)) { setMissing(true); return }
      if (time >= 1) result.time_s = time
      if (capped) { result.capped = true; result.rounds = whole(first.rounds); result.reps = whole(first.reps) }
      if (initial.splits_s) result.splits_s = initial.splits_s
    } else if (amrap) {
      if (windows > 1) result.windows = scores.map((w) => ({ rounds: whole(w.rounds), reps: whole(w.reps) }))
      else if (!amountOnly) {
        result.rounds = whole(first.rounds)
        if (whole(first.reps) > 0) result.reps = whole(first.reps)
        if (initial.splits_s && initial.splits_s.length === result.rounds) result.splits_s = initial.splits_s
      }
    } else result.rounds = whole(first.rounds)
    const amounts = answer(amountFields)
    if (amountOnly && !amounts) { setMissing(true); return }
    if (amounts) result.amounts = amounts
    const weights = answer(kgFields)
    if (weights) result.weights = weights
    if (paired && variant) result.variant = variant
    if (level !== 'written') result.level = level
    if (initial.note) result.note = initial.note
    onSave(result)
  }

  const setScore = (i: number, patch: Partial<{ rounds: string; reps: string }>) => setScores((prev) => prev.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const unit = (kind: RowField['kind']) => (kind === 'kg' ? 'kg' : t(`workouts:wod.unit.${kind}`))
  const fieldRow = (f: RowField) => {
    const name = exName(rows.find((r) => r.position === f.position)?.exercise)
    return (
      <div key={`${f.kind}:${f.position}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <span className="min-w-0 flex-1 basis-[45%] text-[0.98rem] leading-[1.3] text-ink [overflow-wrap:anywhere]">{name}</span>
        <span className={`flex items-center gap-2 ${f.planned.length > 1 ? 'w-full flex-wrap' : 'shrink-0'}`}>
          {f.planned.map((_, i) => (
            <input
              key={i} type="text" inputMode={f.kind === 'kg' ? 'decimal' : 'numeric'} value={shown(f, i)} placeholder="–"
              onChange={(e) => setTyped((prev) => ({ ...prev, [keyOf(f, i)]: e.target.value }))} onFocus={(e) => e.target.select()}
              aria-label={`${name}, ${unit(f.kind)}${f.planned.length > 1 ? `, ${i + 1}` : ''}`}
              className="h-12 w-[72px] rounded-control border-0 bg-surface text-center text-[1.05rem] font-semibold tabular-nums text-ink shadow-card outline-none placeholder:text-faint focus:ring-2 focus:ring-accent/40"
            />
          ))}
          <span className="text-[0.9rem] text-muted">{unit(f.kind)}</span>
        </span>
      </div>
    )
  }

  return (
    <Sheet label={t('sessions:wod.resultTitle')} closeLabel={t('sessions:actions.close')} onClose={onClose}>
      <div className="space-y-6 pt-3" data-testid="wod-result">
        <p className="text-[0.95rem] text-muted">{formatLine(format, rows, t as never)}</p>

        {race ? (
          <div className="space-y-3">
            <div className="mx-auto grid max-w-[260px] grid-cols-[1fr_auto_1fr] items-center gap-2" role="group" aria-label={t('sessions:wod.time')}>
              <input type="text" inputMode="numeric" value={min} onChange={(e) => { setMin(e.target.value); setMissing(false) }} onFocus={(e) => e.target.select()} placeholder="0" aria-label={t('sessions:wod.minutes')} className={BOX} />
              <span className="font-display text-[1.5rem] text-ink">:</span>
              <input type="text" inputMode="numeric" value={sec} onChange={(e) => { setSec(e.target.value); setMissing(false) }} onFocus={(e) => e.target.select()} placeholder="00" aria-label={t('sessions:wod.seconds')} className={BOX} />
            </div>
            <label className="flex min-h-[48px] cursor-pointer items-center justify-center gap-3 text-[0.98rem] text-ink">
              <input type="checkbox" checked={capped} onChange={(e) => setCapped(e.target.checked)} className="h-5 w-5 accent-accent" />
              {t('sessions:wod.notFinished')}
            </label>
          </div>
        ) : null}

        {!amountOnly && (!race || capped) ? scores.map((s, i) => (
          <div key={i} className="space-y-3" data-testid={`wod-window-${i}`}>
            {windows > 1 ? <p className="text-center text-[0.95rem] font-semibold text-ink">{t('sessions:wod.window', { n: i + 1 })}</p> : null}
            {(planned ?? 2) > 1 ? <Stepper label={t(format.format === 'emom' ? 'sessions:wod.roundsDone' : 'sessions:wod.fullRounds')} value={s.rounds} onChange={(v) => setScore(i, { rounds: v })} step={1} max={planned ?? 99} /> : null}
            {format.format !== 'emom' ? <Stepper label={t((planned ?? 2) > 1 ? 'sessions:wod.extraReps' : 'sessions:wod.repsDone')} value={s.reps} onChange={(v) => setScore(i, { reps: v })} step={1} max={999} /> : null}
          </div>
        )) : null}

        {amountFields.length > 0 ? (
          <div className="space-y-3">
            <p className="text-[0.95rem] font-medium text-ink">{t('sessions:wod.amounts')}</p>
            {amountFields.map(fieldRow)}
          </div>
        ) : null}

        {paired ? <VariantPicker /> : null}

        {kgFields.length > 0 ? (
          <div className="space-y-3">
            <p className="text-[0.95rem] font-medium text-ink">{t('sessions:wod.weights')}</p>
            {kgFields.map(fieldRow)}
          </div>
        ) : null}

        {levels.length > 1 ? (
          <div className="space-y-2">
            <p className="text-[0.95rem] font-medium text-ink">{t('sessions:wod.version')}</p>
            <Pills options={levels} value={level} onChange={setLevel} label={t('sessions:wod.version')} render={(l) => (l === 'written' ? t('sessions:wod.asWritten') : t(`workouts:wod.level.${l}`))} />
          </div>
        ) : null}

        <div>
          {missing ? <p role="alert" className="mb-3 text-center text-[0.95rem] text-danger">{t(race ? 'sessions:wod.timeMissing' : 'sessions:wod.amountMissing')}</p> : null}
          <button type="button" onClick={save} disabled={pending} className={PRIMARY} data-testid="wod-save"><CheckIcon size={22} />{t('sessions:wod.save')}</button>
          {!editing ? <button type="button" onClick={onSkip} className={`mt-1 ${LINK}`}>{t('sessions:wod.without')}</button> : null}
        </div>
      </div>
    </Sheet>
  )
}
