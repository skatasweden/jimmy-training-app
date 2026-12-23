import { useExerciseName } from '@/hooks/useExerciseName'
import { useOwnText } from '@/hooks/useOwnText'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useExerciseMediaUrls, useExercises, type Exercise } from '@/hooks/useExercises'
import { DemoVideo } from '@/components/media/DemoVideo'
import { PlayIcon, PlusIcon } from '@/features/train/session/icons'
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
    const list = needle ? all.filter((e) => e.name.toLowerCase().includes(needle) || Object.values(e.translations ?? {}).some((tr) => tr.name.toLowerCase().includes(needle))) : all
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
        <ul className="border-t border-line list-none p-0 m-0 max-h-[520px] overflow-y-auto overflow-x-hidden">
          {items.map((ex) => (
            <PickerRow key={ex.id} orgId={orgId} ex={ex} open={open === ex.id} onToggle={() => setOpen((cur) => (cur === ex.id ? null : ex.id))} onPick={() => onPick(ex)} />
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/**
 * One exercise: its image, its name and a "+" that adds it. A tap on the image opens a panel under
 * the row — the clip, how to do it, and "Lägg till i passet" — so you know the movement first.
 */
function PickerRow({ orgId, ex, open, onToggle, onPick }: { orgId: string; ex: Exercise; open: boolean; onToggle: () => void; onPick: () => void }) {
  const exName = useExerciseName()
  const own = useOwnText()
  const { t } = useTranslation(['workouts', 'exercises'])
  const hasMedia = !!(ex.media?.image || ex.media?.video)
  const urls = useExerciseMediaUrls(orgId, ex.id, hasMedia)
  const thumb = urls.data?.image ?? null
  const video = urls.data?.video ?? null
  const frame = 'relative h-[60px] w-[48px] shrink-0 overflow-hidden rounded sm:h-[70px] sm:w-[56px]'
  return (
    <li className="border-b border-line" data-testid="picker-row">
      <div className="flex items-center gap-3 py-2.5 sm:gap-4">
        {video || thumb ? (
          <button
            type="button"
            onClick={video ? onToggle : undefined}
            aria-label={t('workouts:rows.preview', { name: exName(ex) })}
            aria-expanded={video ? open : undefined}
            disabled={!video}
            data-testid="picker-thumb"
            className={`group ${frame} bg-paper-3 [touch-action:manipulation] ${video ? 'cursor-pointer' : ''} ${open ? 'outline outline-2 outline-offset-2 outline-ink' : ''}`}
          >
            {thumb ? <img src={thumb} alt="" className="h-full w-full object-cover transition-transform duration-[250ms] group-hover:scale-[1.04]" decoding="async" loading="lazy" /> : null}
            {video ? (
              <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink/55 text-paper transition-colors duration-[250ms] group-hover:bg-ink/75">
                  <PlayIcon size={13} className="translate-x-[1px]" />
                </span>
              </span>
            ) : null}
          </button>
        ) : (
          <span className={`${frame} bg-paper-2`} aria-hidden="true" data-testid="picker-thumb-empty" />
        )}
        <button type="button" onClick={onPick} className="min-w-0 flex-1 py-1 text-left cursor-pointer group/name [touch-action:manipulation]">
          {/* a name can be one long word ("…(cykel/löpning/rodd/…)"): the column shrinks and breaks after a slash */}
          <span className="block font-display text-[1.02rem] leading-[1.25] text-ink transition-colors duration-[250ms] group-hover/name:text-accent sm:text-[1.08rem]">{breakAfterSlash(exName(ex))}</span>
          <span className="mt-1 block font-mono text-[0.72rem] tracking-[0.04em] text-faint">{t(`exercises:movement.${ex.movement_pattern}`)} · {t(`exercises:loadType.${ex.load_type}`)}</span>
        </button>
        <button
          type="button"
          onClick={onPick}
          // The same action as the name — a visible "+" for the eye; screen readers and the keyboard use the name.
          tabIndex={-1}
          aria-hidden="true"
          data-testid="picker-add"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-line text-ink transition-colors duration-[250ms] hover:border-ink active:bg-paper-2 [touch-action:manipulation]"
        >
          <PlusIcon size={16} />
        </button>
      </div>
      {open && video ? (
        <div className="mb-3 grid gap-4 rounded bg-paper-2 p-3 sm:grid-cols-[200px_minmax(0,1fr)] sm:items-start sm:gap-5 sm:p-4" data-testid="picker-preview">
          <DemoVideo src={video} poster={thumb} className="max-w-[260px] sm:max-w-none" />
          <div className="min-w-0 space-y-4">
            {ex.description ? <p className="whitespace-pre-line text-[0.9rem] leading-[1.6] text-muted">{own.description(ex.description, ex.translations)}</p> : null}
            <Button type="button" variant="ghost" onClick={onPick}>{t('workouts:rows.addToWorkout')}</Button>
          </div>
        </div>
      ) : null}
    </li>
  )
}
