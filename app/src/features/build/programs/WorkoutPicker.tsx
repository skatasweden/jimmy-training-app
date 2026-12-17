import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkouts, type WorkoutSummary } from '@/hooks/useWorkouts'
import { LIST_CARD, QUIET, SEARCH } from '@/components/soft/soft'
import { PlusIcon } from '@/features/train/session/icons'
import { ROW, Thumb } from '../ui'
import { useContentName } from '@/hooks/useContentName'

/**
 * The workout picker of the program editors, shown in a sheet (Skapa, 2026-12-17): a white round
 * search, "Vilodag", and your workouts as one white card of rows with their covers — tap one to
 * add it as a day. The list is fetched once (≤500) and filtered in the browser so typing never
 * waits. `title` names the target (the grid cell).
 */
export function WorkoutPicker({
  orgId,
  title,
  onPick,
  onRest,
}: {
  orgId: string
  title?: string
  onPick: (w: WorkoutSummary) => void
  onRest: () => void
  /** Kept for the callers; the sheet around the picker closes it. */
  onClose?: () => void
}) {
  const names = useContentName()
  const { t } = useTranslation(['programs', 'common'])
  const [q, setQ] = useState('')
  const lib = useWorkouts(orgId)
  const items = useMemo(() => {
    const all = lib.data ?? []
    const needle = q.trim().toLowerCase()
    const list = needle ? all.filter((w) => names.workout(w).toLowerCase().includes(needle) || w.tags.some((tag) => tag.toLowerCase().includes(needle))) : all
    return list
  }, [lib.data, q])

  return (
    <div className="space-y-4" data-testid="workout-picker">
      {title ? <p className="text-[0.95rem] text-muted">{title}</p> : null}
      <label className="block">
        <span className="sr-only">{t('programs:days.search')}</span>
        <input type="search" className={SEARCH} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('programs:days.search')} autoComplete="off" enterKeyHint="search" />
      </label>
      <button type="button" onClick={onRest} className={`${QUIET} w-full`}>{t('programs:days.addRest')}</button>
      {lib.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {lib.data && lib.data.length === 0 ? <p className="text-[0.9rem] text-muted">{t('programs:days.libraryEmpty')}</p> : null}
      {lib.data && lib.data.length > 0 && items.length === 0 ? <p className="text-[0.9rem] text-muted">{t('programs:days.noMatch')}</p> : null}
      {items.length > 0 ? (
        <ul className={LIST_CARD}>
          {items.map((w) => (
            <li key={w.id}>
              <button type="button" onClick={() => onPick(w)} className={`${ROW} w-full`}>
                <Thumb url={w.cover_url} name={names.workout(w)} shape="wide" />
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-[1.05rem] leading-[1.2] text-ink [overflow-wrap:anywhere]">{names.workout(w)}</span>
                  <span className="mt-1 block text-[0.85rem] text-muted">
                    {t('programs:days.exercises', { count: w.exercise_count })}
                    {w.est_duration_min ? ` · ${t('programs:days.minutes', { n: w.est_duration_min })}` : ''}
                  </span>
                </span>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-tint text-accent" aria-hidden="true"><PlusIcon size={16} /></span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
