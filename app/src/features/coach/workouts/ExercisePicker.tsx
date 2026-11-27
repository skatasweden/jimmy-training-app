import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useExercises, type Exercise } from '@/hooks/useExercises'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { breakAfterSlash } from '@/lib/text'

/**
 * Inline exercise picker for the builder: a search field over the org's library and a short
 * hairline list — tap a name to add it as a row. No modal (DESIGN_SYSTEM: builders are inline).
 * The library is fetched once (≤500 rows) and filtered client-side so typing never waits.
 */
export function ExercisePicker({ orgId, onPick, onClose, autoFocus = true }: { orgId: string; onPick: (ex: Exercise) => void; onClose: () => void; autoFocus?: boolean }) {
  const { t } = useTranslation(['workouts', 'exercises', 'common'])
  const [q, setQ] = useState('')
  const lib = useExercises(orgId)
  const items = useMemo(() => {
    const all = lib.data ?? []
    const needle = q.trim().toLowerCase()
    const list = needle ? all.filter((e) => e.name.toLowerCase().includes(needle) || (e.name_en ?? '').toLowerCase().includes(needle)) : all
    return list.slice(0, 12)
  }, [lib.data, q])

  return (
    <div className="rounded border border-line bg-paper p-4 md:p-5 space-y-3" data-testid="exercise-picker">
      <div className="flex items-center gap-3">
        <label className="block flex-1">
          <span className="sr-only">{t('workouts:rows.search')}</span>
          <Input type="search" autoFocus={autoFocus} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('workouts:rows.search')} autoComplete="off" />
        </label>
        <Button type="button" variant="ghost" onClick={onClose}>{t('common:actions.cancel')}</Button>
      </div>
      {lib.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
      {lib.data && lib.data.length === 0 ? <p className="text-[0.85rem] text-muted">{t('workouts:rows.libraryEmpty')}</p> : null}
      {lib.data && lib.data.length > 0 && items.length === 0 ? <p className="text-[0.85rem] text-muted">{t('workouts:rows.noMatch')}</p> : null}
      {items.length > 0 ? (
        <ul className="border-t border-line list-none p-0 m-0 max-h-[320px] overflow-y-auto overflow-x-hidden">
          {items.map((ex) => (
            <li key={ex.id} className="border-b border-line">
              <button
                type="button"
                onClick={() => onPick(ex)}
                className="w-full min-h-[48px] py-2 flex items-center justify-between gap-4 text-left cursor-pointer hover:text-accent transition-colors duration-[250ms] [touch-action:manipulation]"
              >
                {/* a name can be one long word ("…(cykel/löpning/rodd/…)"): the column shrinks and breaks after a slash */}
                <span className="min-w-0 flex-1 text-[0.95rem] text-ink">{breakAfterSlash(ex.name)}</span>
                <span className="font-mono text-[0.75rem] tracking-[0.02em] text-faint shrink-0">{t(`exercises:movement.${ex.movement_pattern}`)} · {t(`exercises:loadType.${ex.load_type}`)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
