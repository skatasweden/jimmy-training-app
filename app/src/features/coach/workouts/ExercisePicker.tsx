import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useExerciseMediaUrls, useExercises, type Exercise } from '@/hooks/useExercises'
import { DemoVideo } from '@/components/media/DemoVideo'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { breakAfterSlash } from '@/lib/text'

/**
 * Inline exercise picker for the builder: a search field over the org's library and a short
 * hairline list — tap a name to add it as a row. No modal (DESIGN_SYSTEM: builders are inline).
 * The library is fetched once (≤500 rows) and filtered client-side so typing never waits.
 * Each row leads with the exercise's image; a tap on it opens the demo clip inline under the row
 * (one at a time), so you see the movement before you add it.
 */
export function ExercisePicker({ orgId, onPick, onClose, autoFocus = true }: { orgId: string; onPick: (ex: Exercise) => void; onClose: () => void; autoFocus?: boolean }) {
  const { t } = useTranslation(['workouts', 'exercises', 'common'])
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)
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
        <ul className="border-t border-line list-none p-0 m-0 max-h-[440px] overflow-y-auto overflow-x-hidden">
          {items.map((ex) => (
            <PickerRow key={ex.id} orgId={orgId} ex={ex} open={open === ex.id} onToggle={() => setOpen((cur) => (cur === ex.id ? null : ex.id))} onPick={() => onPick(ex)} />
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/** One exercise: its image (a tap shows the clip under the row) and its name (a tap adds it). */
function PickerRow({ orgId, ex, open, onToggle, onPick }: { orgId: string; ex: Exercise; open: boolean; onToggle: () => void; onPick: () => void }) {
  const { t } = useTranslation(['workouts', 'exercises'])
  const hasMedia = !!(ex.media?.image || ex.media?.video)
  const urls = useExerciseMediaUrls(orgId, ex.id, hasMedia)
  const thumb = urls.data?.image ?? null
  const video = urls.data?.video ?? null
  return (
    <li className="border-b border-line" data-testid="picker-row">
      <div className="flex items-center gap-3">
        {video || thumb ? (
          <button
            type="button"
            onClick={video ? onToggle : undefined}
            aria-label={t('workouts:rows.preview', { name: ex.name })}
            aria-expanded={video ? open : undefined}
            disabled={!video}
            data-testid="picker-thumb"
            className={`relative h-[60px] w-[48px] shrink-0 overflow-hidden rounded border bg-paper-3 [touch-action:manipulation] ${open ? 'border-ink' : 'border-line'} ${video ? 'cursor-pointer' : ''}`}
          >
            {thumb ? <img src={thumb} alt="" className="h-full w-full object-cover" decoding="async" loading="lazy" /> : null}
            {video ? (
              <span className="absolute bottom-1 right-1 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-ink/60 text-paper" aria-hidden="true">
                <svg width="8" height="9" viewBox="0 0 8 9" fill="currentColor"><path d="M0 0l8 4.5L0 9z" /></svg>
              </span>
            ) : null}
          </button>
        ) : (
          <span className="h-[60px] w-[48px] shrink-0 rounded border border-line-soft bg-paper-2" aria-hidden="true" data-testid="picker-thumb-empty" />
        )}
        <button
          type="button"
          onClick={onPick}
          className="min-w-0 flex-1 min-h-[48px] py-2 flex flex-col items-start gap-0.5 text-left cursor-pointer hover:text-accent transition-colors duration-[250ms] [touch-action:manipulation] sm:flex-row sm:items-center sm:justify-between sm:gap-4"
        >
          {/* a name can be one long word ("…(cykel/löpning/rodd/…)"): the column shrinks and breaks after a slash */}
          <span className="min-w-0 max-w-full text-[0.95rem] text-ink sm:flex-1">{breakAfterSlash(ex.name)}</span>
          {/* beside the image the meta goes under the name on a phone, so the row never gets wider than the list */}
          <span className="font-mono text-[0.75rem] tracking-[0.02em] text-faint sm:shrink-0">{t(`exercises:movement.${ex.movement_pattern}`)} · {t(`exercises:loadType.${ex.load_type}`)}</span>
        </button>
      </div>
      {open && video ? (
        <div className="pb-3 pl-[60px]" data-testid="picker-preview">
          <DemoVideo src={video} poster={thumb} className="max-w-[220px]" />
        </div>
      ) : null}
    </li>
  )
}
