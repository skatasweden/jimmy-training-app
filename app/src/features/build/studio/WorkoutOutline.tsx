import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { prescriptionFromDraft, supersetLabels, summarizeTargets } from '@/lib/prescription'
import { useExercises } from '@/hooks/useExercises'
import { useExerciseName } from '@/hooks/useExerciseName'
import type { Workout } from '@/hooks/useWorkouts'
import { FACT } from '@/components/soft/soft'
import type { WorkoutEditor } from '../workouts/useWorkoutEditor'
import { equipmentOf, totalsView, warningsByKey } from './coach-view'
import { PANE_SCROLL, PaneToggle } from './StudioFrame'
import type { FocusField } from './StudioRow'

export type StudioView = 'rows' | 'about'

/** Which field a warning is about: the click opens the row on it (spec 2026-12-18 §6.1). */
export const WARNING_FIELD: Record<string, FocusField> = {
  rest_missing: 'rest',
  timed_exercise_without_time: 'target',
  timing_in_notes: 'notes',
  intensity_missing: 'load',
}

const TAB = (on: boolean) => `min-h-[40px] flex-1 whitespace-nowrap rounded-full px-2.5 text-[0.88rem] font-medium transition-colors duration-150 ${on ? 'bg-ink text-paper' : 'text-ink hover:bg-paper-2'}`
const HEAD = 'mb-2 font-mono text-[0.72rem] uppercase tracking-[0.12em] text-faint'

/**
 * The studio's left pane (spec 2026-12-18 §6.1): Övningar / Om passet, a jump list of the rows,
 * how the coach will run the workout (the server's totals of the last SAVED version), the
 * equipment it needs and what the coach warns about. Everything here is display: the order,
 * clocks and warnings are `server/coach/script.ts`'s.
 */
export function WorkoutOutline({ editor, workout, view, onView, onSelectRow, selectedKeys }: {
  editor: WorkoutEditor
  workout: Workout
  view: StudioView
  onView: (v: StudioView) => void
  onSelectRow: (key: string, field?: FocusField) => void
  selectedKeys: string[]
}) {
  const { t } = useTranslation(['build', 'exercises'])
  const { orgId } = useActiveOrg()
  const exName = useExerciseName()
  const exercises = useExercises(orgId)
  const { drafts } = editor
  const saved = editor.status === 'saved'
  const labels = supersetLabels(drafts.map((d) => d.superset_group))
  const warnings = saved ? warningsByKey(workout, drafts) : []
  const warned = new Set(warnings.map((w) => w.key))
  const totals = totalsView(workout.coach, drafts.length)
  const equipment = equipmentOf(drafts, exercises.data ?? [])
  const given = workout.est_duration_min
  const showGiven = !!given && totals.minutes > 0 && Math.abs(given - totals.minutes) / totals.minutes > 0.2
  const tt = (key: string, opts?: Record<string, unknown>) => String(t(key, opts as never))

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="workout-outline">
      <div className="flex shrink-0 items-center gap-1 border-b border-line-soft px-3 py-2">
        <div role="tablist" aria-label={t('build:studio.panes.outline')} className="flex min-w-0 flex-1 gap-1">
          <button type="button" role="tab" aria-selected={view === 'rows'} onClick={() => onView('rows')} className={TAB(view === 'rows')}>{t('build:studio.outline.rows')}</button>
          <button type="button" role="tab" aria-selected={view === 'about'} onClick={() => onView('about')} className={TAB(view === 'about')}>{t('build:studio.outline.about')}</button>
        </div>
        <PaneToggle side="left" />
      </div>

      <div className={`${PANE_SCROLL} space-y-7 px-3 pb-8 pt-3`}>
        <section aria-label={t('build:studio.outline.rows')}>
          {drafts.length === 0 ? (
            <p className="px-2 text-[0.9rem] text-muted">{t('build:studio.outline.empty')}</p>
          ) : (
            <ol className="space-y-0.5" data-testid="outline-rows">
              {drafts.map((d, i) => {
                const name = d.exercise ? exName({ id: d.exercise_id, name: d.exercise.name }) : '—'
                const on = selectedKeys.includes(d.key)
                return (
                  <li key={d.key}>
                    <button type="button" onClick={() => onSelectRow(d.key)} aria-current={on || undefined} className={`flex min-h-[40px] w-full items-center gap-2 rounded-control px-2 text-left transition-colors duration-150 ${on ? 'bg-paper-2' : 'hover:bg-paper-2/60'}`} data-testid={`outline-row-${i}`}>
                      <span className="w-5 shrink-0 text-right text-[0.8rem] tabular-nums text-faint">{i + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          {labels[i] ? <span className="shrink-0 rounded-full bg-ink px-1.5 text-[0.68rem] font-semibold leading-[1.4] text-paper">{labels[i]}</span> : null}
                          <span className="truncate text-[0.9rem] text-ink">{name}</span>
                        </span>
                        <span className="block truncate text-[0.78rem] tabular-nums text-muted">{summarizeTargets(prescriptionFromDraft(d), tt)}</span>
                      </span>
                      {editor.rowErrors[d.key] ? <span className="h-2 w-2 shrink-0 rounded-full bg-danger" aria-label={t('build:studio.outline.hasError')} /> : warned.has(d.key) ? <span className="h-2 w-2 shrink-0 rounded-full bg-rest-ink" aria-label={t('build:studio.outline.hasWarning')} /> : null}
                    </button>
                  </li>
                )
              })}
            </ol>
          )}
        </section>

        <section aria-labelledby="studio-totals" className={`px-2 transition-opacity duration-200 ${saved ? '' : 'opacity-60'}`} data-testid="outline-totals">
          <h3 id="studio-totals" className={HEAD}>{t('build:studio.totals.title')}</h3>
          <div className="flex flex-wrap gap-1.5 tabular-nums">
            {totals.minutes > 0 ? <span className={FACT}>{t('build:studio.totals.estimated', { n: totals.minutes })}</span> : null}
            {totals.sets > 0 ? <span className={FACT}>{t('build:studio.totals.sets', { count: totals.sets })}</span> : null}
            <span className={FACT}>{t('build:studio.totals.exercises', { count: totals.exercises })}</span>
          </div>
          {totals.workMinutes > 0 ? <p className="mt-2 text-[0.85rem] text-muted">{t('build:studio.totals.work', { n: totals.workMinutes })}</p> : null}
          {showGiven ? <p className="mt-1 text-[0.85rem] text-muted">{t('build:studio.totals.given', { n: given })}</p> : null}
          {!saved ? <p className="mt-2 text-[0.82rem] text-muted">{t('build:studio.totals.stale')}</p> : null}

          <h3 className={`${HEAD} mt-5`}>{t('build:studio.totals.equipment')}</h3>
          {equipment.length ? (
            <div className="flex flex-wrap gap-1.5" data-testid="outline-equipment">
              {equipment.map((e) => <span key={e} className={FACT}>{t(`exercises:equipment.${e}`)}</span>)}
            </div>
          ) : <p className="text-[0.85rem] text-muted">{t('build:studio.totals.noEquipment')}</p>}
        </section>

        <section aria-labelledby="studio-warnings" className="px-2" data-testid="outline-warnings">
          <h3 id="studio-warnings" className={HEAD}>{t('build:studio.warnings.title')}</h3>
          {!saved ? (
            <p className="text-[0.85rem] text-muted">{t('build:studio.totals.stale')}</p>
          ) : warnings.length === 0 ? (
            <p className="text-[0.85rem] leading-[1.5] text-muted">{t('build:studio.warnings.none')}</p>
          ) : (
            <ul className="space-y-1">
              {warnings.map((w, i) => (
                <li key={`${w.key}-${w.code}-${i}`}>
                  <button type="button" onClick={() => onSelectRow(w.key, WARNING_FIELD[w.code])} className="flex w-full gap-2 rounded-control px-2 py-2 text-left text-[0.88rem] leading-[1.45] text-ink hover:bg-paper-2" data-testid="outline-warning">
                    <span className="mt-[7px] h-2 w-2 shrink-0 rounded-full bg-rest-ink" aria-hidden="true" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <span className="font-semibold">{w.exercise}</span> — {t(`build:studio.warnings.${w.code}`, { defaultValue: t('build:studio.warnings.unknown') })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

/** The rail's badge: how many things the coach warns about (only for a saved workout). */
export function OutlineRailBadge({ editor, workout }: { editor: WorkoutEditor; workout: Workout }) {
  const { t } = useTranslation('build')
  if (editor.status !== 'saved') return null
  const n = warningsByKey(workout, editor.drafts).length
  if (!n) return null
  return (
    <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-rest px-1.5 text-[0.75rem] font-semibold tabular-nums text-rest-ink" title={t('build:studio.warnings.count', { count: n })} aria-label={t('build:studio.warnings.count', { count: n })} data-testid="outline-rail-badge">
      {n}
    </span>
  )
}
