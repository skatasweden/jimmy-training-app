import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkouts, type WorkoutSummary } from '@/hooks/useWorkouts'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { useContentName } from '@/hooks/useContentName'

/**
 * Inline workout picker for the program editors (the ExercisePicker recipe over the org's
 * workouts): a search field, a "rest day" shortcut and a short hairline list — tap a name to add
 * it as a day. No modal (DESIGN_SYSTEM: builders are inline). The list is fetched once (≤500)
 * and filtered client-side so typing never waits. `title` names the target (e.g. the grid cell).
 */
export function WorkoutPicker({
  orgId,
  title,
  onPick,
  onRest,
  onClose,
}: {
  orgId: string
  title?: string
  onPick: (w: WorkoutSummary) => void
  onRest: () => void
  onClose: () => void
}) {
  const names = useContentName()
  const { t } = useTranslation(['programs', 'common'])
  const [q, setQ] = useState('')
  const lib = useWorkouts(orgId)
  const items = useMemo(() => {
    const all = lib.data ?? []
    const needle = q.trim().toLowerCase()
    const list = needle ? all.filter((w) => names.workout(w).toLowerCase().includes(needle) || w.tags.some((tag) => tag.toLowerCase().includes(needle))) : all
    return list.slice(0, 12)
  }, [lib.data, q])

  return (
    <div className="rounded border border-line bg-paper p-4 md:p-5 space-y-3" data-testid="workout-picker">
      {title ? <p className="eyebrow eyebrow--faint">{title}</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <label className="block flex-1 min-w-[200px]">
          <span className="sr-only">{t('programs:days.search')}</span>
          <Input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('programs:days.search')} autoComplete="off" />
        </label>
        <Button type="button" variant="ghost" onClick={onRest}>{t('programs:days.addRest')}</Button>
        <Button type="button" variant="ghost" onClick={onClose}>{t('common:actions.cancel')}</Button>
      </div>
      {lib.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
      {lib.data && lib.data.length === 0 ? <p className="text-[0.85rem] text-muted">{t('programs:days.libraryEmpty')}</p> : null}
      {lib.data && lib.data.length > 0 && items.length === 0 ? <p className="text-[0.85rem] text-muted">{t('programs:days.noMatch')}</p> : null}
      {items.length > 0 ? (
        <ul className="border-t border-line list-none p-0 m-0 max-h-[320px] overflow-y-auto overflow-x-hidden">
          {items.map((w) => (
            <li key={w.id} className="border-b border-line">
              <button
                type="button"
                onClick={() => onPick(w)}
                className="w-full min-h-[44px] py-2 flex items-center justify-between gap-4 text-left cursor-pointer hover:text-accent transition-colors duration-[250ms] [touch-action:manipulation]"
              >
                <span className="text-[0.95rem] text-ink">{names.workout(w)}</span>
                <span className="font-mono text-[0.75rem] tracking-[0.02em] text-faint shrink-0">
                  {t('programs:days.exercises', { count: w.exercise_count })}
                  {w.est_duration_min ? ` · ${t('programs:days.minutes', { n: w.est_duration_min })}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
