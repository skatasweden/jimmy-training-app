import { useDraggable } from '@dnd-kit/core'
import { useDeferredValue, useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { apiErrorText } from '@/lib/api-errors'
import { breakAfterSlash } from '@/lib/text'
import { EQUIPMENT, LOAD_TYPES, MOVEMENT_PATTERNS, useExerciseImages, useExerciseMediaUrls, useExercises, type Exercise } from '@/hooks/useExercises'
import { useExerciseName } from '@/hooks/useExerciseName'
import { DemoVideo } from '@/components/media/DemoVideo'
import { LIST_CARD } from '@/components/soft/soft'
import { CloseIcon, PlayIcon, PlusIcon } from '@/features/train/session/icons'
import { filterExercises, hasExactName, hasVideo, NO_FILTER, rankByName, sheetFilterCount, similarTo, type GalleryFilter } from '../exercises/gallery-filter'
import { QuickCreate } from '../exercises/QuickCreate'
import { useStudio } from './StudioContext'
import { PANE_SCROLL, PaneToggle } from './StudioFrame'
import { useInStudioDnd } from './StudioDnd'
import { libraryDragId, type LibraryDragData } from './studio-drop'

/** The id `/` focuses (WorkoutStudio's global key). */
export const LIBRARY_SEARCH_ID = 'studio-search'

const VIDEO = ['present', 'missing'] as const
/** A 36px pill — the studio's pointer-first size (spec 2026-12-18 §4.4). */
const pill = (on: boolean) => `min-h-[36px] shrink-0 whitespace-nowrap rounded-full px-3 text-[0.88rem] font-medium transition-colors duration-150 ${on ? 'bg-ink text-paper' : 'bg-surface text-ink shadow-card hover:bg-paper-2'}`
const ROUND = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform duration-150 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40'

/**
 * The studio's exercise library (spec 2026-12-18 §6.3): the shared list fetched ONCE and filtered
 * in the browser (search, movement pills, an inline filter block), as a list of 72px rows — a
 * picture, the name, what it is, "I passet" — with ▶ for an inline preview and + that adds after
 * the selected row (Enter in the search adds the first hit). "Hitta liknande" and "Byt övning"
 * narrow it to the same movement, ranked by shared muscles. A missing exercise is created inline.
 * Inside the studio an item can also be dragged (by its picture and name) into a position in the
 * rows (Track D) — + and Enter stay the keyboard path.
 */
export function LibraryPane({ disabledReason }: { disabledReason?: string | null }) {
  const { t } = useTranslation(['build', 'exercises', 'common'])
  const { orgId } = useActiveOrg()
  const exName = useExerciseName()
  const { activeEditor: editor, libraryMode: mode, setLibraryMode } = useStudio()
  const list = useExercises(orgId)
  const images = useExerciseImages(orgId)
  const [f, setF] = useState<GalleryFilter>(NO_FILTER)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const [creating, setCreating] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const all = useMemo(() => list.data ?? [], [list.data])
  const deferred = useDeferredValue(f)

  const modeKey = mode.kind === 'browse' ? 'browse' : `${mode.kind}:${mode.rowKey}`
  useEffect(() => { setShowAll(false); setCreating(null) }, [modeKey])

  const target = mode.kind === 'browse' ? null : all.find((e) => e.id === mode.exerciseId) ?? null
  const narrowed = target && !showAll
  const base = useMemo(() => (narrowed && target ? similarTo(target, all) : all), [narrowed, target, all])
  const shown = useMemo(() => rankByName(filterExercises(base, deferred), deferred.q), [base, deferred])
  const q = f.q.trim()
  const offerCreate = !!q && !hasExactName(all, q)
  const more = sheetFilterCount(f)
  const swapping = mode.kind === 'swap'
  // a swap replaces a row, so a full workout still swaps; adding waits for room
  const blocked = disabledReason ?? (!editor ? t('build:studio.library.noEditor') : swapping ? null : editor.full)
  const rowName = mode.kind === 'browse' ? null : editor?.rowName(mode.rowKey) ?? null

  function choose(ex: Exercise) {
    if (!editor) return
    if (mode.kind === 'swap') {
      editor.swap(mode.rowKey, ex)
      setLibraryMode({ kind: 'browse' })
    } else if (mode.kind === 'similar') editor.insertAfter(mode.rowKey, ex)
    else editor.insert(ex)
  }
  function onSearchKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      if (blocked) return
      // from the search as typed, not the deferred list: a fast "name + Enter" never adds a stale hit
      const first = rankByName(filterExercises(base, f), f.q)[0]
      if (first) {
        choose(first)
        e.currentTarget.select()
      } else if (q) setCreating(q)
    } else if (e.key === 'Escape') {
      if (mode.kind !== 'browse') setLibraryMode({ kind: 'browse' })
      else if (f.q) setF({ ...f, q: '' })
      else return
      e.preventDefault()
      e.stopPropagation()
    }
  }

  const hint = swapping ? null : mode.kind === 'similar' && rowName
    ? t('build:studio.library.after', { name: rowName })
    : editor?.anchorName ? t('build:studio.library.after', { name: editor.anchorName }) : t('build:studio.library.end')

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="library-pane">
      <div className="shrink-0 space-y-3 border-b border-line-soft px-4 pb-3 pt-3">
        <div className="flex items-center gap-2">
          <label className="block min-w-0 flex-1">
            <span className="sr-only">{t('build:studio.library.searchLabel')}</span>
            <input
              id={LIBRARY_SEARCH_ID}
              type="search"
              value={f.q}
              onChange={(e) => setF({ ...f, q: e.target.value })}
              onKeyDown={onSearchKey}
              placeholder={t('build:studio.library.search')}
              autoComplete="off"
              enterKeyHint="go"
              className="block min-h-[44px] w-full rounded-full bg-surface px-4 font-body text-[16px] text-ink shadow-card outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-ink/20"
            />
          </label>
          <button type="button" aria-expanded={filtersOpen} aria-controls="studio-library-filters" onClick={() => setFiltersOpen((o) => !o)} className={pill(more > 0 || filtersOpen)} data-testid="library-filter">
            {more ? t('build:studio.library.filterCount', { count: more }) : t('build:studio.library.filter')}
          </button>
          <PaneToggle side="right" />
        </div>

        <div
          role="group"
          aria-label={t('exercises:list.filterMovement')}
          onWheel={(e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY }}
          className="-mx-4 flex gap-1.5 overflow-x-auto overflow-y-hidden overscroll-x-contain px-4 pb-1 pt-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          data-testid="library-movements"
        >
          <button type="button" aria-pressed={f.movement === null} onClick={() => setF({ ...f, movement: null })} className={pill(f.movement === null)}>{t('build:gallery.all')}</button>
          {MOVEMENT_PATTERNS.map((m) => (
            <button key={m} type="button" aria-pressed={f.movement === m} onClick={() => setF({ ...f, movement: f.movement === m ? null : m })} className={pill(f.movement === m)}>{t(`exercises:movement.${m}`)}</button>
          ))}
        </div>

        {filtersOpen ? (
          <div id="studio-library-filters" className="space-y-3 rounded-control bg-paper-2 p-3" data-testid="library-filters">
            <FilterRow label={t('exercises:list.filterLoad')}>
              {LOAD_TYPES.map((v) => <button key={v} type="button" aria-pressed={f.load === v} onClick={() => setF({ ...f, load: f.load === v ? null : v })} className={pill(f.load === v)}>{t(`exercises:loadType.${v}`)}</button>)}
            </FilterRow>
            <FilterRow label={t('exercises:list.filterEquipment')}>
              {EQUIPMENT.map((v) => <button key={v} type="button" aria-pressed={f.equipment === v} onClick={() => setF({ ...f, equipment: f.equipment === v ? null : v })} className={pill(f.equipment === v)}>{t(`exercises:equipment.${v}`)}</button>)}
            </FilterRow>
            <FilterRow label={t('exercises:list.filterVideo')}>
              {VIDEO.map((v) => <button key={v} type="button" aria-pressed={f.video === v} onClick={() => setF({ ...f, video: f.video === v ? null : v })} className={pill(f.video === v)}>{t(`exercises:list.video_${v}`)}</button>)}
            </FilterRow>
            {more ? <button type="button" onClick={() => setF({ ...f, load: null, equipment: null, video: null })} className="min-h-[36px] text-[0.88rem] font-medium text-ink underline underline-offset-4">{t('exercises:list.clearFilters')}</button> : null}
          </div>
        ) : null}

        {mode.kind !== 'browse' && rowName ? (
          <div className="flex items-center gap-2 rounded-control bg-accent-tint py-1 pl-3 pr-1 text-accent" data-testid="library-mode">
            <p className="min-w-0 flex-1 truncate text-[0.9rem] font-semibold">{t(swapping ? 'build:studio.library.swapTitle' : 'build:studio.library.similarTitle', { name: rowName })}</p>
            {narrowed ? <button type="button" onClick={() => setShowAll(true)} className="min-h-[36px] shrink-0 px-2 text-[0.85rem] font-medium underline underline-offset-4">{t('build:studio.library.showAll')}</button> : null}
            <button type="button" onClick={() => setLibraryMode({ kind: 'browse' })} aria-label={t('build:studio.library.leave')} title={t('build:studio.library.leave')} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-surface"><CloseIcon size={16} /></button>
          </div>
        ) : null}

        {blocked ? <p className="text-[0.85rem] text-muted">{blocked}</p> : hint ? <p className="truncate text-[0.85rem] text-muted" data-testid="library-hint">{hint}</p> : null}
      </div>

      <div className={`${PANE_SCROLL} px-4 pb-6 pt-3`} data-testid="library-scroll">
        {list.isLoading ? <p className="font-mono text-[0.8rem] uppercase tracking-[0.12em] text-faint">{t('common:loading')}</p> : null}
        {list.isError ? (
          <div className="space-y-2">
            <p className="text-[0.9rem] text-ink">{apiErrorText(list.error)}</p>
            <button type="button" onClick={() => void list.refetch()} className={pill(false)}>{t('common:autosave.retry')}</button>
          </div>
        ) : null}

        {creating !== null ? (
          <div className="rounded-card bg-surface p-4 shadow-card" data-testid="library-create">
            <QuickCreate
              orgId={orgId}
              initialName={creating}
              compact
              submitLabel={swapping ? t('build:studio.library.createAndSwap') : t('build:studio.library.createAndAdd')}
              onCancel={() => setCreating(null)}
              onCreated={(ex) => { setCreating(null); setF(NO_FILTER); choose(ex) }}
            />
          </div>
        ) : list.data ? (
          <>
            {shown.length === 0 ? (
              <p className="mb-3 text-[0.9rem] leading-[1.6] text-muted">
                {narrowed ? t('build:studio.library.noneSimilar') : q ? t('build:studio.library.noneFor', { q }) : t('exercises:list.emptyFiltered')}
              </p>
            ) : null}
            {shown.length > 0 ? (
              <ul className={LIST_CARD} data-testid="library-list">
                {shown.map((ex) => (
                  <LibraryItem
                    key={ex.id}
                    ex={ex}
                    name={exName(ex)}
                    image={images.data?.[ex.id] ?? null}
                    inWorkout={editor?.exerciseIds.has(ex.id) ?? false}
                    open={preview === ex.id}
                    onPreview={() => setPreview((p) => (p === ex.id ? null : ex.id))}
                    action={swapping ? 'swap' : 'add'}
                    blocked={blocked}
                    onChoose={() => choose(ex)}
                  />
                ))}
              </ul>
            ) : null}
            {offerCreate ? (
              <button type="button" onClick={() => setCreating(q)} disabled={!!blocked} className="mt-3 flex min-h-[56px] w-full items-center gap-3 rounded-card border-2 border-dashed border-line px-4 text-left text-ink transition-colors duration-150 hover:border-ink disabled:opacity-50" data-testid="library-create-row">
                <span className={`${ROUND} bg-accent-tint text-accent`}><PlusIcon size={18} /></span>
                <span className="min-w-0 flex-1 font-display text-[1rem] leading-[1.25] [overflow-wrap:anywhere]">{t('build:gallery.createNamed', { name: q })}</span>
              </button>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  )
}

function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-[0.85rem] font-medium text-muted">{label}</p>
      <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  )
}

/**
 * One exercise: picture, name, what it is; ▶ (or the row) opens its preview inline; + adds it (Byt
 * in swap mode). In the studio the picture + name also drag it into the rows — with a mouse or a
 * thumb only: the keyboard keeps Enter/Space for the preview and + for adding.
 */
function LibraryItem({ ex, name, image, inWorkout, open, onPreview, action, blocked, onChoose }: {
  ex: Exercise
  name: string
  image: string | null
  inWorkout: boolean
  open: boolean
  onPreview: () => void
  action: 'add' | 'swap'
  blocked: string | null
  onChoose: () => void
}) {
  const { t } = useTranslation(['build', 'exercises'])
  const meta = [t(`exercises:movement.${ex.movement_pattern}`), ...ex.equipment.slice(0, 2).map((e) => t(`exercises:equipment.${e}`))].join(' · ')
  const inDnd = useInStudioDnd()
  const canDrag = inDnd && action === 'add' && !blocked
  const drag = useDraggable({ id: libraryDragId(ex.id), data: { kind: 'library', exercise: ex, name, image } satisfies LibraryDragData, disabled: !canDrag })
  // the pointer and touch activators only — the keyboard one would take Enter/Space from the preview
  const { onKeyDown: _keyboard, ...pointer } = (canDrag ? drag.listeners : undefined) ?? {}
  return (
    <li className={`[content-visibility:auto] [contain-intrinsic-size:auto_72px] ${drag.isDragging ? 'opacity-40' : ''}`} data-testid="library-item">
      <div className="flex min-h-[72px] items-center gap-3 px-3 py-2">
        <button
          type="button"
          ref={drag.setNodeRef}
          {...pointer}
          onClick={onPreview}
          aria-expanded={open}
          aria-label={t('build:studio.library.preview', { name })}
          title={canDrag ? t('build:studio.drag.dragHint') : undefined}
          className={`flex min-w-0 flex-1 items-center gap-3 text-left ${canDrag ? 'cursor-grab active:cursor-grabbing' : ''}`}
          data-testid="library-drag"
        >
          <span className="relative flex h-[60px] w-[48px] shrink-0 items-center justify-center overflow-hidden rounded-control bg-paper-2" aria-hidden="true">
            {image ? <img src={image} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" /> : <span className="font-display text-[1.2rem] leading-none text-faint">{(name.trim()[0] ?? '·').toUpperCase()}</span>}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-display text-[1rem] leading-[1.2] text-ink [overflow-wrap:anywhere]" data-testid="library-name">{breakAfterSlash(name)}</span>
            <span className="mt-0.5 block truncate text-[0.8rem] text-muted">{meta}</span>
            {inWorkout ? <span className="mt-0.5 block text-[0.78rem] text-faint">{t('build:studio.library.inWorkout')}</span> : null}
          </span>
        </button>
        {hasVideo(ex) ? (
          <button type="button" onClick={onPreview} aria-hidden="true" tabIndex={-1} className={`${ROUND} text-muted hover:bg-paper-2 hover:text-ink`}>
            <PlayIcon size={14} className="translate-x-[1px]" />
          </button>
        ) : null}
        {action === 'swap' ? (
          <button type="button" onClick={onChoose} disabled={!!blocked} title={blocked ?? undefined} className="inline-flex min-h-[36px] shrink-0 items-center rounded-full bg-paper-2 px-3.5 text-[0.88rem] font-semibold text-ink hover:bg-paper-3 disabled:opacity-40" aria-label={`${t('build:studio.library.swap')} · ${name}`}>
            {t('build:studio.library.swap')}
          </button>
        ) : (
          <button type="button" onClick={onChoose} disabled={!!blocked} title={blocked ?? undefined} className={`${ROUND} bg-accent-tint text-accent hover:bg-accent hover:text-paper`} aria-label={t('build:studio.library.add', { name })} data-testid="library-add">
            <PlusIcon size={18} />
          </button>
        )}
      </div>
      {open ? <Preview ex={ex} /> : null}
    </li>
  )
}

/** The movement before you add it: the clip (fetched only now), how it is done, the muscles. */
function Preview({ ex }: { ex: Exercise }) {
  const { t } = useTranslation(['build', 'common'])
  const { orgId } = useActiveOrg()
  const urls = useExerciseMediaUrls(orgId, ex.id, true)
  const muscles = ex.primary_muscles.join(', ')
  return (
    <div className="space-y-2 px-3 pb-3" data-testid="library-preview">
      {hasVideo(ex) ? (urls.data?.video ? <DemoVideo src={urls.data.video} poster={urls.data.image} className="max-w-[220px]" /> : <p className="text-[0.85rem] text-muted">{t('common:loading')}</p>) : urls.data?.image ? <img src={urls.data.image} alt="" className="block max-w-[220px] rounded" /> : null}
      {ex.description ? <p className="line-clamp-3 whitespace-pre-line text-[0.88rem] leading-[1.5] text-muted">{ex.description}</p> : null}
      {muscles ? <p className="text-[0.82rem] text-faint">{t('build:studio.library.muscles', { list: muscles })}</p> : null}
    </div>
  )
}
