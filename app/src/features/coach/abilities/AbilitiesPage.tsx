import { useState, type FormEvent } from 'react'
import { LIST_CARD, LIST_ROW_PAD, QUIET_SMALL } from '@/components/soft/soft'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { localDay } from '@/lib/day'
import { formatClock, formatNumber } from '@/lib/coach'
import { parseNum } from '@/lib/session'
import { parsePace } from '@/lib/pace'
import {
  METRIC_RANGE, ONE_RM_FORMULAS, ONE_RM_REPS_MAX, PERSON_METRICS, useAbilities, useDeleteExerciseMax, useSetExerciseMax, useSetMetric,
  type Abilities, type ExerciseAbility, type ExerciseMaxInput, type OneRmFormula, type PersonMetric, type ZoneRow,
} from '@/hooks/useAbilities'
import type { Range } from '@/hooks/useSessions'
import type { AutosaveStatus } from '@/hooks/useAutosave'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'
import { PageHeader } from '@/components/ui/PageHeader'
import { SaveStatusChip } from '@/components/ui/SaveStatusChip'
import { Segmented } from '@/components/ui/Segmented'
import { ZoneBars } from '@/components/ui/ZoneBars'
import { ExercisePicker } from '@/features/build/workouts/ExercisePicker'
import { useExerciseName } from '@/hooks/useExerciseName'
import { EditableZones } from '@/features/train/abilities/ZoneSheet'

const H2 = 'font-display text-[1.35rem] leading-[1.15] text-ink'
const META = 'font-mono text-[0.8rem] tracking-[0.02em] text-faint'
const day = (iso: string, locale: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(iso))

/**
 * `/o/:orgId/coach/abilities` — "Förmåga": what the signed-in person can do (spec 2026-11-23 §4.8).
 * Three parts on hairlines: the metrics as a short form that saves a field when you leave it, the
 * person's own zone table, and a max per exercise — what was entered, what the logs say, and the
 * value the workouts use. Nothing is calculated here: the zones, the estimates and the suggestions
 * come from the server (`server/ability/*`); the page shows them and collects numbers. Every save
 * is dated today's local day (`measured_on`), "Använd" the day of the logged set. This is the
 * desktop editor (desktop-only in the nav); the phone edits the same values in its own sheets
 * (`features/train/abilities/`).
 */
export function AbilitiesPage() {
  const { t } = useTranslation(['abilities', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const abilities = useAbilities(orgId)

  return (
    <>
      <PageHeader title={t('abilities:title')} />
      <p className="mb-10 max-w-[68ch] text-[0.95rem] leading-[1.65] text-muted">
        {t('abilities:lead')}{' '}
        <span data-testid="ai-line">{t('abilities:ai')} <Link to={href('/coach/api')} className="link whitespace-nowrap">{t('abilities:aiLink')}</Link></span>
      </p>
      {abilities.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
      {abilities.isError ? <p className="text-[0.85rem] text-danger">{apiErrorText(abilities.error)}</p> : null}
      {abilities.data ? (
        <div className="animate-fade-up space-y-14">
          <MetricsForm orgId={orgId} abilities={abilities.data} />
          <EditableZones orgId={orgId} zones={abilities.data.zones} />
          <Strength orgId={orgId} exercises={abilities.data.exercises} />
        </div>
      ) : null}
    </>
  )
}

export { parsePace } from '@/lib/pace'

/** A stored metric as it is shown: a pace as m:ss, everything else as a localised number. Also the phone's read-only view. */
export const shown = (metric: PersonMetric, value: number | undefined, locale: string) =>
  value === undefined ? '' : metric === 'threshold_pace_s_per_km' ? formatClock(value) : formatNumber(value, locale)

/**
 * The five person-level metrics. No save button: a field is written when you leave it (or press
 * Enter) — a number sets it, an empty field clears it — and the chip says where it stands. A field
 * nobody is typing in always shows what is stored, so a number an AI wrote through the API while
 * the page was open appears here and is never written back over.
 */
function MetricsForm({ orgId, abilities }: { orgId: string; abilities: Abilities }) {
  const { t, i18n } = useTranslation(['abilities', 'common'])
  const save = useSetMetric(orgId)
  const stored = (m: PersonMetric) => shown(m, abilities.metrics[m]?.value, i18n.language)
  /** What is being typed, per field — only while it differs from what is stored. */
  const [edits, setEdits] = useState<Partial<Record<PersonMetric, string>>>({})
  const [errors, setErrors] = useState<Partial<Record<PersonMetric, string>>>({})
  const [failed, setFailed] = useState<PersonMetric | null>(null)
  const drop = <T,>(from: Partial<Record<PersonMetric, T>>, metric: PersonMetric) => { const { [metric]: _gone, ...rest } = from; return rest as Partial<Record<PersonMetric, T>> }

  async function commit(metric: PersonMetric) {
    const typed = edits[metric]
    if (typed === undefined) return
    const raw = typed.trim()
    if (raw === stored(metric) && failed !== metric) {
      // back on what is stored: nothing to write, and nothing wrong any more
      setEdits((e) => drop(e, metric))
      setErrors((e) => drop(e, metric))
      return
    }
    const range = METRIC_RANGE[metric]
    const value = raw === '' ? null : metric === 'threshold_pace_s_per_km' ? parsePace(raw) : parseNum(raw)
    if (raw !== '' && (value === null || value < range.min || value > range.max)) {
      const text = metric === 'threshold_pace_s_per_km' ? t('abilities:metrics.errors.pace', { min: formatClock(range.min), max: formatClock(range.max) }) : t('abilities:metrics.errors.range', range)
      setErrors((e) => ({ ...e, [metric]: text }))
      return
    }
    setErrors((e) => drop(e, metric))
    setFailed(null)
    try {
      await save.mutateAsync(value === null ? { metric, value } : { metric, value, measuredOn: localDay() })
      // the field goes back to showing what is stored — the server rounds to the metric's own precision
      setEdits((e) => (e[metric] === typed ? drop(e, metric) : e))
    } catch {
      setFailed(metric)
    }
  }

  const status: AutosaveStatus = Object.values(errors).some(Boolean) ? 'invalid' : save.isPending ? 'saving' : failed ? 'error' : 'saved'
  const ftp = abilities.metrics.ftp_w?.value
  const weight = abilities.metrics.body_weight_kg?.value
  const hint = (m: PersonMetric) => (m === 'ftp_w' && ftp && weight ? `${t('abilities:metrics.ftp_w.hint')} ${t('abilities:metrics.wPerKg', { n: formatNumber(Math.round((ftp / weight) * 100) / 100, i18n.language) })}` : t(`abilities:metrics.${m}.hint`))

  return (
    <section aria-labelledby="abilities-metrics">
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="abilities-metrics" className={H2}>{t('abilities:metrics.title')}</h2>
        <SaveStatusChip status={status} onRetry={() => { if (failed) void commit(failed) }} />
      </div>
      <form
        className="grid gap-x-6 gap-y-6 border-y border-line py-7 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5" noValidate
        onSubmit={(e: FormEvent) => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.() }}
      >
        {PERSON_METRICS.map((m) => {
          const props = {
            id: `ability-${m}`, value: edits[m] ?? stored(m), invalid: !!errors[m], maxLength: 6,
            onChange: (e: { target: { value: string } }) => setEdits((d) => ({ ...d, [m]: e.target.value })),
            onBlur: () => void commit(m),
          }
          return (
            <Field key={m} label={t(`abilities:metrics.${m}.label`)} htmlFor={`ability-${m}`} error={errors[m]} hint={hint(m)}>
              {m === 'threshold_pace_s_per_km'
                ? <Input {...props} inputMode="decimal" autoComplete="off" placeholder="4:10" className="tabular-nums text-right" />
                : <NumberInput {...props} mode={m === 'vo2max' || m === 'body_weight_kg' ? 'decimal' : 'numeric'} />}
            </Field>
          )
        })}
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden="true">{t('common:actions.save')}</button>
      </form>
    </section>
  )
}

export { ZoneTable } from './ZoneTable'

type Editing = null | { exercise: { id: string; name: string }; isNew: boolean }

/** The grid every strength row (and the column heads above them) sits on from `md`; below it the cells stack. */
const STRENGTH_GRID = 'md:grid md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,0.7fr)_auto] md:items-start md:gap-x-6'

/** The action cell of a strength row and the spacer above it: wide enough for the longest label ("Ange max") on one line. */
const ACTION_CELL = 'md:w-[124px]'

/**
 * A max per exercise: what was entered, what the logs of the last 90 days point at (and from which
 * set), and the one the workouts use — a dash until a max is saved: an estimate is only offered.
 * When the logs say more than the entered max, or there is none, one line offers the number —
 * "Använd" writes it; the system never changes a max by itself.
 */
function Strength({ orgId, exercises }: { orgId: string; exercises: ExerciseAbility[] }) {
  const exName = useExerciseName()
  const { t } = useTranslation(['abilities', 'common'])
  const [picking, setPicking] = useState(false)
  const [editing, setEditing] = useState<Editing>(null)
  const head = 'eyebrow eyebrow--faint'

  return (
    <section aria-labelledby="abilities-strength">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 id="abilities-strength" className={H2}>{t('abilities:strength.title')}</h2>
        {!picking && !editing?.isNew && exercises.length > 0 ? <Button type="button" variant="ghost" onClick={() => { setEditing(null); setPicking(true) }}>{t('abilities:strength.add')}</Button> : null}
      </div>

      {picking ? (
        <div className="mb-6">
          <ExercisePicker orgId={orgId} onClose={() => setPicking(false)} onPick={(ex) => { setPicking(false); setEditing({ exercise: { id: ex.id, name: ex.name }, isNew: !exercises.some((e) => e.exercise.id === ex.id) }) }} />
        </div>
      ) : null}
      {editing?.isNew ? (
        <div className="mb-6" data-testid="new-max">
          <p className="mb-3 font-display text-[1.2rem] leading-[1.15] text-ink">{exName(editing.exercise)}</p>
          <MaxForm orgId={orgId} exerciseId={editing.exercise.id} entered={null} onDone={() => setEditing(null)} />
        </div>
      ) : null}

      {exercises.length === 0 && !picking && !editing ? (
        <EmptyState text={t('abilities:strength.empty')} action={<Button type="button" variant="primary" onClick={() => setPicking(true)}>{t('abilities:strength.add')}</Button>} />
      ) : null}

      {exercises.length > 0 ? (
        <>
          <div className={`hidden border-b border-line pb-3 ${STRENGTH_GRID}`} aria-hidden="true">
            <span className={head}>{t('abilities:strength.exercise')}</span>
            <span className={head}>{t('abilities:strength.entered')}</span>
            <span className={head}>{t('abilities:strength.logged')}</span>
            <span className={head}>{t('abilities:strength.used')}</span>
            <span className={ACTION_CELL} />
          </div>
          <ul className="m-0 list-none border-t border-line p-0 md:border-t-0" data-testid="strength-rows">
            {exercises.map((e) => (
              <StrengthRow
                key={e.exercise.id} orgId={orgId} item={e}
                editing={!!editing && !editing.isNew && editing.exercise.id === e.exercise.id}
                onEdit={(on) => { setPicking(false); setEditing(on ? { exercise: e.exercise, isNew: false } : null) }}
              />
            ))}
          </ul>
        </>
      ) : null}
    </section>
  )
}

function StrengthRow({ orgId, item, editing, onEdit }: { orgId: string; item: ExerciseAbility; editing: boolean; onEdit: (on: boolean) => void }) {
  const exName = useExerciseName()
  const { t, i18n } = useTranslation(['abilities', 'common'])
  const accept = useSetExerciseMax(orgId)
  const [error, setError] = useState<string | null>(null)
  const kg = (n: number) => `${formatNumber(n, i18n.language)} kg`
  const { entered, estimated, suggestion } = item
  const label = 'eyebrow eyebrow--faint mb-1 block md:hidden'
  const value = 'block text-[1rem] tabular-nums text-ink'

  async function acceptSuggestion() {
    if (!suggestion || !estimated) return
    setError(null)
    // dated the day of the logged set the suggestion comes from — that is when it was lifted
    try { await accept.mutateAsync({ exerciseId: item.exercise.id, input: { one_rm_kg: suggestion.one_rm_kg }, measuredOn: localDay(new Date(estimated.from.date)) }) } catch (err) { setError(apiErrorText(err)) }
  }

  return (
    <li className="border-b border-line py-5" data-testid={`strength-${item.exercise.id}`}>
      <div className={`flex flex-col gap-4 ${STRENGTH_GRID}`}>
        <p className="font-display text-[1.2rem] leading-[1.2] text-ink">{exName(item.exercise)}</p>
        <div>
          <span className={label}>{t('abilities:strength.entered')}</span>
          {entered ? (
            <>
              <span className={value}>{kg(entered.one_rm_kg)}</span>
              <span className={`mt-1 block ${META}`}>
                {entered.basis
                  ? t('abilities:strength.fromSet', { weight: formatNumber(entered.basis.weight_kg, i18n.language), reps: entered.basis.reps, formula: t(`abilities:formula.${entered.basis.formula}`) })
                  : day(entered.measured_on ?? entered.updated_at, i18n.language)}
              </span>
            </>
          ) : <span className="text-faint">—</span>}
        </div>
        <div>
          <span className={label}>{t('abilities:strength.logged')}</span>
          {estimated ? (
            <>
              <span className={value}>{kg(estimated.one_rm_kg)}</span>
              <span className={`mt-1 block ${META}`}>{t('abilities:strength.loggedFrom', { weight: formatNumber(estimated.from.weight_kg, i18n.language), reps: estimated.from.reps, date: day(estimated.from.date, i18n.language) })}</span>
              <span className={`mt-1 block ${META}`}>
                {ONE_RM_FORMULAS.filter((f): f is Exclude<OneRmFormula, 'epley'> => f !== 'epley').map((f) => `${t(`abilities:formula.${f}`)} ${formatNumber(estimated.alternatives[f], i18n.language)}`).join(' · ')}
              </span>
            </>
          ) : <span className="text-faint">—</span>}
        </div>
        <div>
          <span className={label}>{t('abilities:strength.used')}</span>
          <span className={`block font-display text-[1.35rem] font-medium leading-[1.1] tabular-nums ${item.in_use_one_rm_kg === null ? 'text-faint' : 'text-ink'}`} data-testid="used-max">{item.in_use_one_rm_kg === null ? '—' : kg(item.in_use_one_rm_kg)}</span>
        </div>
        <div className={`${ACTION_CELL} md:text-right`}>
          <Button type="button" variant="ghost" className="whitespace-nowrap" onClick={() => onEdit(!editing)} aria-expanded={editing}>{editing ? t('common:actions.close') : entered ? t('abilities:strength.edit') : t('abilities:strength.set')}</Button>
        </div>
      </div>

      {suggestion && estimated && !editing ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-l-2 border-accent pl-4" data-testid="suggestion">
          <p className="text-[0.92rem] leading-[1.5] text-ink">
            {t('abilities:strength.suggestion', { weight: formatNumber(estimated.from.weight_kg, i18n.language), reps: estimated.from.reps, date: day(estimated.from.date, i18n.language), kg: formatNumber(suggestion.one_rm_kg, i18n.language) })}
          </p>
          <Button type="button" variant="ghost" loading={accept.isPending} onClick={() => void acceptSuggestion()}>{t('abilities:strength.use')}</Button>
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-3 text-[0.85rem] text-danger">{error}</p> : null}
      {editing ? <div className="mt-5"><MaxForm orgId={orgId} exerciseId={item.exercise.id} entered={entered} onDone={() => onEdit(false)} /></div> : null}
    </li>
  )
}

type MaxMode = 'max' | 'set'

/**
 * Set the max of one exercise: the max itself, or — "Räkna ut från ett set" — a heavy set (kilos ×
 * reps) and a formula; the server does the sum. One hairline panel, inline under its row.
 */
function MaxForm({ orgId, exerciseId, entered, onDone }: { orgId: string; exerciseId: string; entered: ExerciseAbility['entered']; onDone: () => void }) {
  const { t, i18n } = useTranslation(['abilities', 'common'])
  const save = useSetExerciseMax(orgId)
  const remove = useDeleteExerciseMax(orgId)
  const [mode, setMode] = useState<MaxMode>(entered?.basis ? 'set' : 'max')
  const [oneRm, setOneRm] = useState(entered && !entered.basis ? formatNumber(entered.one_rm_kg, i18n.language) : '')
  const [weight, setWeight] = useState(entered?.basis ? formatNumber(entered.basis.weight_kg, i18n.language) : '')
  const [reps, setReps] = useState(entered?.basis ? String(entered.basis.reps) : '')
  const [formula, setFormula] = useState<OneRmFormula>(entered?.basis?.formula ?? 'epley')
  const [error, setError] = useState<string | null>(null)
  const id = (s: string) => `max-${exerciseId}-${s}`
  const limit = METRIC_RANGE.one_rm_kg
  /** A field changed: what the error said is no longer what is in the form. */
  const edit = <V,>(set: (v: V) => void) => (v: V) => { set(v); setError(null) }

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
    const body = input()
    if (!body) return setError(t(mode === 'max' ? 'abilities:form.errors.max' : 'abilities:form.errors.set', { ...limit, reps: ONE_RM_REPS_MAX }))
    setError(null)
    try {
      await save.mutateAsync({ exerciseId, input: body, measuredOn: localDay() })
      onDone()
    } catch (err) { setError(apiErrorText(err)) }
  }

  async function onRemove() {
    setError(null)
    try {
      await remove.mutateAsync(exerciseId)
      onDone()
    } catch (err) { setError(apiErrorText(err)) }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5 rounded border border-line p-5 md:p-6" data-testid="max-form">
      <Segmented<MaxMode> options={['max', 'set']} value={mode} onChange={(m) => { setMode(m); setError(null) }} label={t('abilities:form.mode.label')} render={(m) => t(`abilities:form.mode.${m}`)} />
      {mode === 'max' ? (
        <Field label={t('abilities:form.oneRm')} htmlFor={id('one')}>
          <NumberInput id={id('one')} autoFocus mode="decimal" widthClass="w-[120px]" maxLength={7} value={oneRm} onChange={(e) => edit(setOneRm)(e.target.value)} invalid={!!error && !input()} />
        </Field>
      ) : (
        <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
          <Field label={t('abilities:form.weight')} htmlFor={id('weight')}>
            <NumberInput id={id('weight')} autoFocus mode="decimal" widthClass="w-[120px]" maxLength={7} value={weight} onChange={(e) => edit(setWeight)(e.target.value)} />
          </Field>
          <Field label={t('abilities:form.reps', { max: ONE_RM_REPS_MAX })} htmlFor={id('reps')}>
            <NumberInput id={id('reps')} mode="numeric" widthClass="w-[96px]" maxLength={2} value={reps} onChange={(e) => edit(setReps)(e.target.value)} />
          </Field>
          <div>
            <p className="eyebrow eyebrow--faint mb-2 block">{t('abilities:form.formula')}</p>
            <Segmented<OneRmFormula> options={ONE_RM_FORMULAS} value={formula} onChange={edit(setFormula)} label={t('abilities:form.formula')} render={(f) => t(`abilities:formula.${f}`)} />
          </div>
        </div>
      )}
      {error ? <p role="alert" className="text-[0.85rem] text-danger">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" loading={save.isPending}>{t('common:actions.save')}</Button>
        <Button type="button" variant="ghost" onClick={onDone}>{t('common:actions.cancel')}</Button>
        {entered ? <Button type="button" variant="danger" className="ml-auto" loading={remove.isPending} onClick={() => void onRemove()}>{t('abilities:form.remove')}</Button> : null}
      </div>
    </form>
  )
}
