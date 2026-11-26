import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { formatNumber } from '@/lib/coach'
import { breakAfterSlash } from '@/lib/text'
import { PERSON_METRICS, useAbilities } from '@/hooks/useAbilities'
import type { PublicExerciseAbility } from '@/hooks/useSocial'
import { EmptyState } from '@/components/ui/EmptyState'
import { ZoneTable, shown } from '@/features/coach/abilities/AbilitiesPage'

const H2 = 'font-display text-[1.35rem] leading-[1.15] text-ink'
const META = 'font-mono text-[0.8rem] tracking-[0.02em] text-faint'
const day = (iso: string, locale: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(iso))

/**
 * `/o/:orgId/train/abilities` — "Förmåga" on the phone, opened from the Konto sheet (spec
 * `docs/superpowers/specs/2026-11-26-social-feed-design.md` §5.1). Read-only: the phone shows the
 * abilities and never asks for them (spec 2026-11-23 §4.8) — the metrics, the person's own zones
 * and the max per exercise the workouts use. Editing stays on the desktop's `/coach/abilities`.
 * Nothing is calculated here; the numbers come from `GET /api/abilities/:orgId`.
 */
export function TrainAbilitiesPage() {
  const { t } = useTranslation(['abilities', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const abilities = useAbilities(orgId)
  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-3">{t('abilities:title')}</h1>
      <p className="mb-8 text-[0.95rem] leading-[1.6] text-muted">{t('abilities:phone.editOnComputer')}</p>
      {/* on a computer the editor is one click away: the train pages' uppercase arrow link, on its own line */}
      <p className="-mt-4 mb-8 hidden lg:block">
        <Link to={href('/coach/abilities')} className="link-arrow">{t('abilities:phone.editLink')} <span aria-hidden="true">→</span></Link>
      </p>
      {abilities.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {abilities.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(abilities.error)}</p> : null}
      {abilities.data ? (
        <div className="animate-fade-up space-y-12">
          <Metrics metrics={abilities.data.metrics} />
          <ZoneTable zones={abilities.data.zones} emptyText={t('abilities:phone.zonesEmpty')} stacked />
          <Strength exercises={abilities.data.exercises} />
        </div>
      ) : null}
    </>
  )
}

/**
 * The five person-level metrics as label · value rows; one not set is a dash. Also what a profile
 * shows of somebody's abilities (PersonPage) — `idPrefix` keeps the heading ids apart.
 */
export function Metrics({ metrics, idPrefix = 'phone-abilities' }: { metrics: Record<string, { value: number } | null | undefined>; idPrefix?: string }) {
  const { t, i18n } = useTranslation('abilities')
  return (
    <section aria-labelledby={`${idPrefix}-metrics`}>
      <h2 id={`${idPrefix}-metrics`} className={`mb-4 ${H2}`}>{t('metrics.title')}</h2>
      <dl className="m-0 border-t border-line" data-testid="phone-metrics">
        {PERSON_METRICS.map((m) => {
          const value = shown(m, metrics[m]?.value, i18n.language)
          // the pace label has no unit (the desktop field's hint says "per km"), so the value carries it
          const unit = value && m === 'threshold_pace_s_per_km' ? t('metrics.perKm') : null
          return (
            <div key={m} className="flex min-h-[52px] items-center justify-between gap-4 border-b border-line py-3">
              <dt className="min-w-0 flex-1 text-[0.95rem] text-muted">{t(`metrics.${m}.label`)}</dt>
              <dd className={`m-0 shrink-0 font-display text-[1.2rem] tabular-nums ${value ? 'text-ink' : 'text-faint'}`}>{value || '—'}{unit ? <span className="font-sans text-[0.85rem] text-faint"> {unit}</span> : null}</dd>
            </div>
          )
        })}
      </dl>
    </section>
  )
}

/** A max per exercise: the one the workouts use, and where it comes from (entered, or the logs). Also on a profile. */
export function Strength({ exercises, idPrefix = 'phone-abilities', emptyText }: { exercises: PublicExerciseAbility[]; idPrefix?: string; emptyText?: string }) {
  const { t, i18n } = useTranslation('abilities')
  const kg = (n: number) => `${formatNumber(n, i18n.language)} kg`
  const source = (e: PublicExerciseAbility) => {
    if (e.entered?.basis) return `${t('phone.entered')} · ${t('strength.fromSet', { weight: formatNumber(e.entered.basis.weight_kg, i18n.language), reps: e.entered.basis.reps, formula: t(`formula.${e.entered.basis.formula}`) })}`
    if (e.entered) return t('phone.entered')
    if (e.estimated) return t('phone.fromLogs', { weight: formatNumber(e.estimated.from.weight_kg, i18n.language), reps: e.estimated.from.reps, date: day(e.estimated.from.date, i18n.language) })
    return ''
  }
  // An entered max wins, but the logs may point elsewhere: say so on a line of its own, so the
  // estimate (what a profile used to list as "Bästa lyft") never looks like a second, clashing max.
  const logSays = (e: PublicExerciseAbility) =>
    e.entered && e.estimated && Math.abs(e.estimated.one_rm_kg - e.entered.one_rm_kg) >= 0.5
      ? t('phone.logSays', { kg: formatNumber(e.estimated.one_rm_kg, i18n.language), weight: formatNumber(e.estimated.from.weight_kg, i18n.language), reps: e.estimated.from.reps })
      : null
  return (
    <section aria-labelledby={`${idPrefix}-strength`}>
      <h2 id={`${idPrefix}-strength`} className={`mb-4 ${H2}`}>{t('strength.title')}</h2>
      {exercises.length === 0 ? <EmptyState text={emptyText ?? t('phone.empty')} /> : (
        <ul className="m-0 list-none border-t border-line p-0" data-testid="phone-strength">
          {exercises.map((e) => (
            <li key={e.exercise.id} className="flex min-h-[64px] items-center gap-4 border-b border-line py-3">
              <div className="min-w-0 flex-1">
                <p className="font-display text-[1.1rem] leading-[1.2] text-ink">{breakAfterSlash(e.exercise.name)}</p>
                <p className={`mt-1 ${META}`}>{source(e)}</p>
                {logSays(e) ? <p className={`mt-0.5 ${META}`} data-testid="strength-log-says">{logSays(e)}</p> : null}
              </div>
              <span className="shrink-0 font-display text-[1.3rem] font-medium tabular-nums text-ink">{kg(e.effective_one_rm_kg)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
