import { useMemo, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useWorkouts, type WorkoutSummary } from '@/hooks/useWorkouts'
import { useContentName } from '@/hooks/useContentName'
import { LIST_CARD } from '@/components/soft/soft'
import { CloseIcon, PlusIcon } from '@/features/train/session/icons'
import { Thumb } from '../ui'
import { PANE_SCROLL, PaneToggle } from './StudioFrame'

export const WORKOUT_SEARCH_ID = 'studio-workout-search'

const ROUND = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-tint text-accent transition-colors duration-150 group-hover:bg-accent group-hover:text-paper'

/**
 * The Pass tab of the program studio (spec 2026-12-18 §8.3): your workouts, filtered in the
 * browser, as 64px rows — the cover, the name, `N övningar · M min`, + — and a rest day. "+" adds
 * a day where the hint says (after the selected day, into a chosen cell, or in place of a day's
 * workout); the last row creates a new empty workout and adds it the same way, so a program is
 * built from zero without leaving the screen. Enter adds the first hit (or creates).
 */
export function WorkoutsPane({ hint, explicit, onClearTarget, replacing, blocked, onPick, onRest, onCreate, creating, error, defaultName }: {
  /** Where "+" lands ("Läggs in efter Dag 3"). */
  hint: string
  /** The target was chosen (an outline "+", Byt pass): offer the way back to the selected day. */
  explicit: boolean
  onClearTarget: () => void
  /** Byt pass: + replaces the day's workout; no rest day. */
  replacing: boolean
  /** Why nothing can be added (the 400-day cap) — or null. */
  blocked: string | null
  onPick: (w: WorkoutSummary) => void
  onRest: () => void
  onCreate: (name: string) => void
  creating: boolean
  error: string | null
  /** The new workout's name when the search is empty ("Dag 4", "Vecka 2 · Onsdag"). */
  defaultName: string
}) {
  const { t } = useTranslation(['build', 'programs', 'common'])
  const { orgId } = useActiveOrg()
  const names = useContentName()
  const lib = useWorkouts(orgId)
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const items = useMemo(() => {
    const all = lib.data ?? []
    return needle ? all.filter((w) => names.workout(w).toLowerCase().includes(needle) || w.tags.some((tag) => tag.toLowerCase().includes(needle))) : all
  }, [lib.data, needle, names])
  const newName = q.trim() || defaultName

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      if (blocked || creating) return
      const first = items[0]
      if (first) onPick(first)
      else if (q.trim()) onCreate(q.trim())
      e.currentTarget.select()
    } else if (e.key === 'Escape' && q) {
      e.preventDefault()
      e.stopPropagation()
      setQ('')
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="workouts-pane">
      <div className="shrink-0 space-y-2.5 border-b border-line-soft px-4 pb-3 pt-3">
        <div className="flex items-center gap-2">
          <label className="block min-w-0 flex-1">
            <span className="sr-only">{t('build:studio.program.searchLabel')}</span>
            <input
              id={WORKOUT_SEARCH_ID}
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={onKey}
              placeholder={t('build:studio.program.search')}
              autoComplete="off"
              enterKeyHint="go"
              className="block min-h-[44px] w-full rounded-full bg-surface px-4 font-body text-[16px] text-ink shadow-card outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-ink/20"
            />
          </label>
          <PaneToggle side="right" />
        </div>
        <div className="flex min-h-[28px] items-center gap-2">
          <p className={`min-w-0 flex-1 truncate text-[0.85rem] ${blocked ? 'text-muted' : explicit ? 'font-medium text-accent' : 'text-muted'}`} data-testid="workouts-hint">{blocked ?? hint}</p>
          {explicit ? (
            <button type="button" onClick={onClearTarget} aria-label={t('build:studio.program.clearTarget')} title={t('build:studio.program.clearTarget')} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted hover:bg-paper-2 hover:text-ink"><CloseIcon size={14} /></button>
          ) : null}
        </div>
      </div>

      <div className={`${PANE_SCROLL} space-y-3 px-4 pb-8 pt-3`}>
        {replacing ? null : (
          <button type="button" onClick={onRest} disabled={!!blocked} className="flex min-h-[44px] w-full items-center gap-3 rounded-full bg-paper-2 px-4 text-left text-[0.9rem] font-medium text-ink transition-colors duration-150 hover:bg-paper-3 disabled:opacity-40" data-testid="workouts-rest">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-rest text-rest-ink" aria-hidden="true"><PlusIcon size={13} /></span>
            {t('programs:days.addRest')}
          </button>
        )}
        {lib.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
        {lib.data && lib.data.length === 0 ? <p className="text-[0.9rem] text-muted">{t('build:studio.program.noWorkouts')}</p> : null}
        {lib.data && lib.data.length > 0 && items.length === 0 ? <p className="text-[0.9rem] text-muted">{t('build:studio.program.noMatch', { q: q.trim() })}</p> : null}
        {items.length > 0 ? (
          <ul className={LIST_CARD} data-testid="workouts-list">
            {items.map((w) => {
              const name = names.workout(w)
              return (
                <li key={w.id}>
                  <button type="button" onClick={() => onPick(w)} disabled={!!blocked} aria-label={t('build:studio.program.add', { name })} title={blocked ?? undefined} className="group flex min-h-[64px] w-full items-center gap-3 px-3 py-1.5 text-left transition-colors duration-150 hover:bg-paper disabled:opacity-50">
                    <Thumb url={w.cover_url} name={name} shape="wide" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-display text-[0.98rem] leading-[1.2] text-ink" title={name}>{name}</span>
                      <span className="mt-0.5 block truncate text-[0.8rem] text-muted">
                        {t('programs:days.exercises', { count: w.exercise_count })}
                        {w.est_duration_min ? ` · ${t('programs:days.minutes', { n: w.est_duration_min })}` : ''}
                      </span>
                    </span>
                    <span className={ROUND} aria-hidden="true"><PlusIcon size={16} /></span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : null}
        <button type="button" onClick={() => onCreate(newName)} disabled={!!blocked || creating} className="flex min-h-[56px] w-full items-center gap-3 rounded-card border-2 border-dashed border-line px-4 text-left text-ink transition-colors duration-150 hover:border-ink disabled:opacity-50" data-testid="workouts-create">
          <PlusIcon size={16} />
          <span className="min-w-0 flex-1 truncate text-[0.92rem] font-medium">{creating ? t('common:loading') : t('build:studio.program.newWorkout', { name: newName })}</span>
        </button>
        {error ? <p role="alert" className="text-[0.88rem] text-danger">{error}</p> : null}
      </div>
    </div>
  )
}
