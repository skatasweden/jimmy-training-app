import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { formatNumber } from '@/lib/coach'
import { localDay } from '@/lib/day'
import { breakAfterSlash } from '@/lib/text'
import { PERSON_METRICS, useAbilities, useSetExerciseMax, type ExerciseAbility, type PersonMetric } from '@/hooks/useAbilities'
import type { PublicExerciseAbility } from '@/hooks/useSocial'
import { EmptyState } from '@/components/ui/EmptyState'
import { QUIET } from '@/components/soft/soft'
import { ZoneTable, shown } from '@/features/coach/abilities/AbilitiesPage'
import { MaxSheet, MetricSheet } from './AbilitySheets'
import { TestsSection } from './TestsSection'
import { useExerciseName } from '@/hooks/useExerciseName'
import { ProfilesEntry } from '@/features/train/profiles/ProfilesEntry'

const H2 = 'font-display text-[1.35rem] leading-[1.15] text-ink'
const META = 'font-mono text-[0.8rem] tracking-[0.02em] text-faint'
const day = (iso: string, locale: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(iso))
/** A row that opens a sheet: 64px, press feedback, a chevron (DESIGN_SYSTEM "The phone, 2026-11-22"). */
const ROW_BUTTON = 'flex w-full min-h-[64px] cursor-pointer items-center gap-4 py-3 text-left [touch-action:manipulation] active:bg-paper-2'
const Chevron = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-faint"><path d="m9 6 6 6-6 6" /></svg>

type Editing = null | { kind: 'metric'; metric: PersonMetric } | { kind: 'max'; start: { exercise: { id: string; name: string }; entered: ExerciseAbility['entered'] } | null }

/**
 * `/o/:orgId/train/abilities` — "Förmåga" on the phone, opened from the Konto sheet (spec
 * `docs/superpowers/specs/2026-11-26-social-feed-design.md` §5.1): the metrics, the person's own
 * zones and the max per exercise the workouts use. Since 2026-11-27 (spec
 * `2026-11-27-phone-abilities-edit-design.md`) a row opens a sheet to enter or change it, and
 * "Lägg till max" searches the shared list — so a person needs neither an AI nor the computer.
 * Every save carries the day it was measured. Nothing is calculated here; the numbers come from
 * `GET /api/abilities/:orgId`. The zones are read-only (worked out from the metrics).
 */
export function TrainAbilitiesPage() {
  const { t } = useTranslation(['abilities', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const abilities = useAbilities(orgId)
  const accept = useSetExerciseMax(orgId)
  const [editing, setEditing] = useState<Editing>(null)
  const [useError, setUseError] = useState<string | null>(null)
  const close = () => setEditing(null)

  async function use(e: PublicExerciseAbility & { suggestion?: ExerciseAbility['suggestion'] }) {
    if (!e.suggestion || !e.estimated) return
    setUseError(null)
    // dated the day of the logged set the suggestion comes from — that is when it was lifted
    try { await accept.mutateAsync({ exerciseId: e.exercise.id, input: { one_rm_kg: e.suggestion.one_rm_kg }, measuredOn: localDay(new Date(e.estimated.from.date)) }) } catch (err) { setUseError(apiErrorText(err)) }
  }

  const data = abilities.data
  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-3">{t('abilities:title')}</h1>
      <p className="mb-8 text-[0.95rem] leading-[1.6] text-muted">{t('abilities:phone.lead')}</p>
      {/* on a computer the full editor (with the zone table and the four formulas) is one click away */}
      <p className="-mt-4 mb-8 hidden lg:block">
        <Link to={href('/coach/abilities')} className="link-arrow">{t('abilities:phone.editLink')} <span aria-hidden="true">→</span></Link>
      </p>
      {abilities.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {abilities.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(abilities.error)}</p> : null}
      {data ? (
        <div className="animate-fade-up space-y-12">
          <Metrics metrics={data.metrics} onEdit={(metric) => setEditing({ kind: 'metric', metric })} />
          <ZoneTable zones={data.zones} stacked />
          <Strength
            exercises={data.exercises}
            onEdit={(e) => setEditing({ kind: 'max', start: { exercise: e.exercise, entered: data.exercises.find((x) => x.exercise.id === e.exercise.id)?.entered ?? null } })}
            onAdd={() => setEditing({ kind: 'max', start: null })}
            onUse={(e) => void use(e)}
            usePending={accept.isPending}
            useError={useError}
          />
          <TestsSection orgId={orgId} />
        </div>
      ) : null}
      {data ? <ProfilesEntry /> : null}
      {data && editing?.kind === 'metric' ? <MetricSheet orgId={orgId} metric={editing.metric} current={data.metrics[editing.metric]} onClose={close} /> : null}
      {data && editing?.kind === 'max' ? <MaxSheet orgId={orgId} start={editing.start} listed={data.exercises} onClose={close} /> : null}
    </>
  )
}

/**
 * The five person-level metrics as label · value rows; one not set is a dash. Also what a profile
 * shows of somebody's abilities (PersonPage) — `idPrefix` keeps the heading ids apart. With
 * `onEdit` (your own page) each row is a button that opens the metric's sheet; without it the rows
 * only show (somebody else's profile).
 */
export function Metrics({ metrics, idPrefix = 'phone-abilities', onEdit }: { metrics: Record<string, { value: number } | null | undefined>; idPrefix?: string; onEdit?: (m: PersonMetric) => void }) {
  const { t, i18n } = useTranslation('abilities')
  const parts = (m: PersonMetric) => {
    const value = shown(m, metrics[m]?.value, i18n.language)
    // the pace label has no unit (the desktop field's hint says "per km"), so the value carries it
    const unit = value && m === 'threshold_pace_s_per_km' ? t('metrics.perKm') : null
    return { value, unit }
  }
  const valueClass = (value: string) => `m-0 shrink-0 font-display text-[1.2rem] tabular-nums ${value ? 'text-ink' : 'text-faint'}`
  const unitSpan = (unit: string | null) => (unit ? <span className="font-sans text-[0.85rem] text-faint"> {unit}</span> : null)
  return (
    <section aria-labelledby={`${idPrefix}-metrics`}>
      <h2 id={`${idPrefix}-metrics`} className={`mb-4 ${H2}`}>{t('metrics.title')}</h2>
      {onEdit ? (
        <ul className="m-0 list-none border-t border-line p-0" data-testid="phone-metrics">
          {PERSON_METRICS.map((m) => {
            const { value, unit } = parts(m)
            return (
              <li key={m} className="border-b border-line">
                <button type="button" aria-haspopup="dialog" onClick={() => onEdit(m)} className={ROW_BUTTON}>
                  <span className="min-w-0 flex-1 text-[0.95rem] text-muted">{t(`metrics.${m}.label`)}</span>
                  <span className={valueClass(value)}>{value || '—'}{unitSpan(unit)}</span>
                  <Chevron />
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <dl className="m-0 border-t border-line" data-testid="phone-metrics">
          {PERSON_METRICS.map((m) => {
            const { value, unit } = parts(m)
            return (
              <div key={m} className="flex min-h-[52px] items-center justify-between gap-4 border-b border-line py-3">
                <dt className="min-w-0 flex-1 text-[0.95rem] text-muted">{t(`metrics.${m}.label`)}</dt>
                <dd className={valueClass(value)}>{value || '—'}{unitSpan(unit)}</dd>
              </div>
            )
          })}
        </dl>
      )}
    </section>
  )
}

/** A row of the strength list: what a profile gets, plus — on your own page — the suggestion the logs make. */
type StrengthItem = PublicExerciseAbility & { suggestion?: ExerciseAbility['suggestion'] }

/**
 * A max per exercise: the one the workouts use, and where it comes from (entered — and when — or
 * the logs). Also on a profile, read-only. With `onEdit` / `onAdd` / `onUse` (your own page) a row
 * opens its sheet, "Lägg till max" opens the search, and a suggestion from the logs gets "Använd".
 */
export function Strength({ exercises, idPrefix = 'phone-abilities', emptyText, onEdit, onAdd, onUse, usePending = false, useError = null }: {
  exercises: StrengthItem[]
  idPrefix?: string
  emptyText?: string
  onEdit?: (e: StrengthItem) => void
  onAdd?: () => void
  onUse?: (e: StrengthItem) => void
  usePending?: boolean
  useError?: string | null
}) {
  const exName = useExerciseName()
  const { t, i18n } = useTranslation('abilities')
  const n = (x: number) => formatNumber(x, i18n.language)
  const kg = (x: number) => `${n(x)} kg`
  const source = (e: StrengthItem) => {
    const en = e.entered
    if (en) {
      // the day it was measured; on your own page the day it was entered when none was given (a profile has only measured_on)
      const updated = 'updated_at' in en && typeof en.updated_at === 'string' ? en.updated_at : null
      const when = en.measured_on ?? updated
      const head = when ? t('phone.enteredOn', { date: day(when, i18n.language) }) : t('phone.entered')
      return en.basis ? `${head} · ${t('strength.fromSet', { weight: n(en.basis.weight_kg), reps: en.basis.reps, formula: t(`formula.${en.basis.formula}`) })}` : head
    }
    if (e.estimated) return t('phone.fromLogs', { weight: n(e.estimated.from.weight_kg), reps: e.estimated.from.reps, date: day(e.estimated.from.date, i18n.language) })
    return ''
  }
  // An entered max wins, but the logs may point elsewhere: say so on a line of its own, so the
  // estimate (what a profile used to list as "Bästa lyft") never looks like a second, clashing max.
  // Where the logs point HIGHER and you can act on it, the suggestion line below says it instead.
  const logSays = (e: StrengthItem) =>
    e.entered && e.estimated && Math.abs(e.estimated.one_rm_kg - e.entered.one_rm_kg) >= 0.5 && !(onUse && e.suggestion)
      ? t('phone.logSays', { kg: n(e.estimated.one_rm_kg), weight: n(e.estimated.from.weight_kg), reps: e.estimated.from.reps })
      : null
  const text = (e: StrengthItem) => (
    <div className="min-w-0 flex-1">
      <p className="font-display text-[1.1rem] leading-[1.2] text-ink">{breakAfterSlash(exName(e.exercise))}</p>
      <p className={`mt-1 ${META}`}>{source(e)}</p>
      {logSays(e) ? <p className={`mt-0.5 ${META}`} data-testid="strength-log-says">{logSays(e)}</p> : null}
    </div>
  )
  // an estimate nobody approved yet is not in use (1.12.0): shown quieter, never as the max
  const value = (e: StrengthItem) => <span className={`shrink-0 font-display text-[1.3rem] font-medium tabular-nums ${e.entered ? 'text-ink' : 'text-faint'}`}>{kg(e.effective_one_rm_kg)}</span>
  const add = onAdd ? <button type="button" aria-haspopup="dialog" className={QUIET} onClick={onAdd}>{t('strength.add')}</button> : null
  return (
    <section aria-labelledby={`${idPrefix}-strength`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id={`${idPrefix}-strength`} className={H2}>{t('strength.title')}</h2>
        {exercises.length > 0 ? add : null}
      </div>
      {exercises.length === 0 ? <EmptyState text={emptyText ?? t('strength.empty')} action={add} /> : (
        <ul className="m-0 list-none border-t border-line p-0" data-testid="phone-strength">
          {exercises.map((e) => (
            <li key={e.exercise.id} className="border-b border-line">
              {onEdit
                ? <button type="button" aria-haspopup="dialog" onClick={() => onEdit(e)} className={ROW_BUTTON}>{text(e)}{value(e)}<Chevron /></button>
                : <div className="flex min-h-[64px] items-center gap-4 py-3">{text(e)}{value(e)}</div>}
              {onUse && e.suggestion && e.estimated ? (
                <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 border-l-2 border-accent pl-4" data-testid="phone-suggestion">
                  <p className="min-w-0 flex-1 basis-[12rem] text-[0.92rem] leading-[1.5] text-ink">
                    {t('strength.suggestion', { weight: n(e.estimated.from.weight_kg), reps: e.estimated.from.reps, date: day(e.estimated.from.date, i18n.language), kg: n(e.suggestion.one_rm_kg) })}
                  </p>
                  <button type="button" className={QUIET} disabled={usePending} onClick={() => onUse(e)}>{t('strength.use')}</button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {useError ? <p role="alert" className="mt-3 text-[0.85rem] text-danger">{useError}</p> : null}
    </section>
  )
}
