import { useMemo, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { EQUIPMENT, LOAD_TYPES, MOVEMENT_PATTERNS, useCreateExercise, useExerciseImages, useExerciseMediaUrls, useExercises, type Exercise, type LoadType, type MovementPattern } from '@/hooks/useExercises'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useOwnText } from '@/hooks/useOwnText'
import { CheckIcon, PlayIcon, PlusIcon } from '@/features/train/session/icons'
import { DemoVideo } from '@/components/media/DemoVideo'
import { Input } from '@/components/ui/Input'
import { Pills } from '@/components/ui/Pills'
import { Sheet } from '@/components/ui/Sheet'
import { FACT, PRIMARY, QUIET, SEARCH } from '@/components/soft/soft'
import { breakAfterSlash } from '@/lib/text'
import { filterExercises, hasExactName, hasVideo, NO_FILTER, sheetFilterCount, type GalleryFilter } from './gallery-filter'

const VIDEO = ['present', 'missing'] as const

/**
 * THE exercise gallery (Skapa, 2026-12-17): every exercise of the shared list as a picture tile —
 * a search, the movement patterns as a row of pills, the rest of the filters in a sheet. The list
 * is fetched ONCE and every filter runs in the browser; the pictures come in ONE signed call
 * (`useExerciseImages`) and load lazily as they scroll in. When what you look for is missing, the
 * last tile creates it.
 *
 * `browse`: a tile opens the exercise. `pick`: a tile is chosen (a numbered green check, in the
 * order you tapped), the ▶ on it shows the movement first, and a missing exercise is created
 * right here and chosen at once.
 */
export function ExerciseGallery(props:
  | { orgId: string; mode: 'browse' }
  | { orgId: string; mode: 'pick'; selected: readonly string[]; onToggle: (ex: Exercise) => void }) {
  const { orgId, mode } = props
  const { t } = useTranslation(['build', 'exercises', 'common'])
  const href = useOrgHref()
  const list = useExercises(orgId)
  const images = useExerciseImages(orgId)
  const [f, setF] = useState<GalleryFilter>(NO_FILTER)
  const [sheet, setSheet] = useState(false)
  const [preview, setPreview] = useState<Exercise | null>(null)
  const [creating, setCreating] = useState<string | null>(null)
  const all = useMemo(() => list.data ?? [], [list.data])
  const shown = useMemo(() => filterExercises(all, f), [all, f])
  const more = sheetFilterCount(f)
  const q = f.q.trim()
  const offerCreate = !hasExactName(all, q)
  const filtered = !!(q || f.movement || more)

  if (creating !== null && mode === 'pick') {
    return <QuickCreate orgId={orgId} initialName={creating} onCancel={() => setCreating(null)} onCreated={(ex) => { setCreating(null); setF(NO_FILTER); props.onToggle(ex) }} />
  }

  const createTile = mode === 'pick'
    ? <button type="button" onClick={() => setCreating(q)} className={CREATE_TILE} data-testid="gallery-create">{createInner(q ? t('build:gallery.createNamed', { name: q }) : t('build:gallery.createNew'))}</button>
    : <Link to={href(`/train/build/exercises/new${q ? `?name=${encodeURIComponent(q)}` : ''}`)} className={CREATE_TILE} data-testid="gallery-create">{createInner(q ? t('build:gallery.createNamed', { name: q }) : t('build:gallery.createNew'))}</Link>

  return (
    <div data-testid="exercise-gallery">
      <div className="flex items-center gap-2">
        <label className="block min-w-0 flex-1">
          <span className="sr-only">{t('exercises:list.search')}</span>
          <input type="search" className={SEARCH} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder={t('build:gallery.search')} autoComplete="off" enterKeyHint="search" />
        </label>
        <button type="button" onClick={() => setSheet(true)} aria-haspopup="dialog" className={`relative flex h-12 shrink-0 items-center gap-2 rounded-full px-4 text-[0.95rem] font-medium shadow-card [touch-action:manipulation] active:scale-[0.97] ${more ? 'bg-ink text-paper' : 'bg-surface text-ink'}`}>
          <FilterIcon />
          <span>{more ? t('build:gallery.filterCount', { count: more }) : t('build:gallery.filter')}</span>
        </button>
      </div>

      {/* the movement patterns: one row you swipe on the phone, wrapped on a computer */}
      <div role="group" aria-label={t('exercises:list.filterMovement')} data-swipe-own className="-mx-5 mt-3 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0">
        <PillButton on={f.movement === null} onClick={() => setF({ ...f, movement: null })}>{t('build:gallery.all')}</PillButton>
        {MOVEMENT_PATTERNS.map((m) => (
          <PillButton key={m} on={f.movement === m} onClick={() => setF({ ...f, movement: f.movement === m ? null : m })}>{t(`exercises:movement.${m}`)}</PillButton>
        ))}
      </div>

      <div className="mt-4 flex min-h-[32px] flex-wrap items-center gap-x-3 gap-y-1">
        {list.data ? <span className={FACT} data-testid="gallery-count">{t('exercises:list.count', { count: shown.length })}</span> : null}
        {filtered ? <button type="button" onClick={() => setF(NO_FILTER)} className="min-h-[44px] text-[0.9rem] font-medium text-ink underline underline-offset-4 [touch-action:manipulation]">{t('exercises:list.clearFilters')}</button> : null}
      </div>

      {list.isLoading ? <p className="mt-6 text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {list.isError ? <p className="mt-6 text-[0.9rem] text-danger">{apiErrorText(list.error)}</p> : null}

      {list.data ? (
        <>
          {shown.length === 0 ? <p className="mt-4 text-[0.95rem] leading-[1.6] text-muted">{q ? t('build:gallery.noneFor', { q }) : t('exercises:list.emptyFiltered')}</p> : null}
          <ul className="m-0 mt-3 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 lg:grid-cols-4" data-testid="gallery-grid">
            {shown.map((ex) => (
              <li key={ex.id} className="min-w-0">
                <Tile
                  ex={ex}
                  image={images.data?.[ex.id] ?? null}
                  to={mode === 'browse' ? href(`/train/build/exercises/${ex.id}`) : undefined}
                  order={mode === 'pick' ? props.selected.indexOf(ex.id) : -1}
                  onPick={mode === 'pick' ? () => props.onToggle(ex) : undefined}
                  onPreview={mode === 'pick' && hasVideo(ex) ? () => setPreview(ex) : undefined}
                />
              </li>
            ))}
            {offerCreate ? <li className="min-w-0">{createTile}</li> : null}
          </ul>
        </>
      ) : null}

      {sheet ? <FilterSheet f={f} onChange={setF} onClose={() => setSheet(false)} count={shown.length} /> : null}
      {preview ? createPortal(
        <PreviewSheet orgId={orgId} ex={preview} chosen={mode === 'pick' && props.selected.includes(preview.id)} onClose={() => setPreview(null)} onPick={mode === 'pick' ? () => { props.onToggle(preview); setPreview(null) } : undefined} />,
        document.body,
      ) : null}
    </div>
  )
}

const CREATE_TILE = 'flex aspect-[4/5] w-full flex-col items-center justify-center gap-3 rounded-card border-2 border-dashed border-line bg-paper px-3 text-center text-ink [touch-action:manipulation] active:scale-[0.98] transition-transform duration-150'
function createInner(text: string) {
  return (
    <>
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-accent text-paper"><PlusIcon size={22} /></span>
      <span className="font-display text-[1rem] leading-[1.25] [overflow-wrap:anywhere]">{text}</span>
    </>
  )
}

function PillButton({ on, onClick, children }: { on: boolean; onClick: () => void; children: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`min-h-[44px] shrink-0 whitespace-nowrap rounded-full px-4 text-[0.95rem] font-medium [touch-action:manipulation] active:scale-[0.97] ${on ? 'bg-ink text-paper' : 'bg-surface text-ink shadow-card'}`}>
      {children}
    </button>
  )
}

/** One exercise: its picture (4:5), its name, its movement. In pick mode the whole tile chooses; ▶ shows the movement. */
function Tile({ ex, image, to, order, onPick, onPreview }: { ex: Exercise; image: string | null; to?: string; order: number; onPick?: () => void; onPreview?: () => void }) {
  const exName = useExerciseName()
  const { t } = useTranslation(['build', 'exercises'])
  const name = exName(ex)
  const chosen = order >= 0
  const picture = (
    <span className={`relative block aspect-[4/5] w-full overflow-hidden rounded-card bg-paper-2 ${chosen ? 'ring-[3px] ring-accent ring-offset-2 ring-offset-paper' : ''}`}>
      {image ? (
        <img src={image} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" decoding="async" />
      ) : (
        <span className="flex h-full w-full flex-col items-center justify-center gap-1 px-3 text-center" aria-hidden="true">
          <span className="font-display text-[2.6rem] leading-none text-faint">{(name.trim()[0] ?? '·').toUpperCase()}</span>
          <span className="text-[0.78rem] text-faint">{t(`exercises:movement.${ex.movement_pattern}`)}</span>
        </span>
      )}
      {hasVideo(ex) && !onPreview ? (
        <span className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-ink/55 text-paper" aria-hidden="true"><PlayIcon size={12} className="translate-x-[1px]" /></span>
      ) : null}
      {chosen ? (
        <span className="absolute left-2 top-2 flex h-8 min-w-8 items-center justify-center gap-1 rounded-full bg-accent px-2 text-[0.9rem] font-semibold text-paper animate-pop" data-testid="tile-order">
          <CheckIcon size={14} />{order + 1}
        </span>
      ) : null}
    </span>
  )
  const words = (
    <span className="mt-2 block px-1">
      <span className="block font-display text-[1rem] leading-[1.2] text-ink [overflow-wrap:anywhere]">{breakAfterSlash(name)}</span>
      <span className="mt-0.5 block truncate text-[0.8rem] text-muted">{[t(`exercises:movement.${ex.movement_pattern}`), ...ex.equipment.slice(0, 1).map((e) => t(`exercises:equipment.${e}`))].join(' · ')}</span>
    </span>
  )
  const box = 'group block w-full text-left [touch-action:manipulation] active:scale-[0.98] transition-transform duration-150'
  if (to) return <Link to={to} className={box} data-testid="gallery-tile">{picture}{words}</Link>
  return (
    <div className="relative">
      <button type="button" onClick={onPick} aria-pressed={chosen} aria-label={name} className={box} data-testid="gallery-tile">{picture}{words}</button>
      {onPreview ? (
        <button type="button" onClick={onPreview} aria-label={t('build:gallery.preview', { name })} className="absolute right-1 top-1 flex h-11 w-11 items-center justify-center [touch-action:manipulation]" data-testid="tile-preview">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ink/60 text-paper"><PlayIcon size={13} className="translate-x-[1px]" /></span>
        </button>
      ) : null}
    </div>
  )
}

/** The filters that do not fit a row: load, equipment, video — each a set of pills; "Visa N övningar" closes. */
function FilterSheet({ f, onChange, onClose, count }: { f: GalleryFilter; onChange: (f: GalleryFilter) => void; onClose: () => void; count: number }) {
  const { t } = useTranslation(['build', 'exercises', 'common'])
  const sheet = (
    <Sheet label={t('build:gallery.filter')} closeLabel={t('common:actions.close')} onClose={onClose}>
      <div className="mt-4 space-y-6">
        <div>
          <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('exercises:list.filterLoad')}</p>
          <Pills label={t('exercises:list.filterLoad')} options={LOAD_TYPES} value={f.load} onChange={(v) => onChange({ ...f, load: f.load === v ? null : v })} render={(v) => t(`exercises:loadType.${v}`)} />
        </div>
        <div>
          <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('exercises:list.filterEquipment')}</p>
          <Pills label={t('exercises:list.filterEquipment')} options={EQUIPMENT} value={f.equipment} onChange={(v) => onChange({ ...f, equipment: f.equipment === v ? null : v })} render={(v) => t(`exercises:equipment.${v}`)} />
        </div>
        <div>
          <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('exercises:list.filterVideo')}</p>
          <Pills label={t('exercises:list.filterVideo')} options={VIDEO} value={f.video} onChange={(v) => onChange({ ...f, video: f.video === v ? null : v })} render={(v) => t(`exercises:list.video_${v}`)} />
        </div>
        <div className="space-y-2 pt-2">
          <button type="button" onClick={onClose} className={PRIMARY}>{t('build:gallery.show', { count })}</button>
          {sheetFilterCount(f) ? <button type="button" onClick={() => onChange({ ...f, load: null, equipment: null, video: null })} className={`${QUIET} w-full`}>{t('exercises:list.clearFilters')}</button> : null}
        </div>
      </div>
    </Sheet>
  )
  return createPortal(sheet, document.body)
}

/** The movement before you choose it: the clip, how it is done, and Välj. One signed call, only when opened. */
function PreviewSheet({ orgId, ex, chosen, onClose, onPick }: { orgId: string; ex: Exercise; chosen: boolean; onClose: () => void; onPick?: () => void }) {
  const exName = useExerciseName()
  const own = useOwnText()
  const { t } = useTranslation(['build', 'common'])
  const urls = useExerciseMediaUrls(orgId, ex.id, true)
  return (
    <Sheet label={exName(ex)} closeLabel={t('common:actions.close')} onClose={onClose}>
      <div className="mt-4 space-y-4">
        {urls.data?.video ? <DemoVideo src={urls.data.video} poster={urls.data.image} className="mx-auto max-w-[320px]" /> : <p className="text-[0.9rem] text-muted">{t('common:loading')}</p>}
        {ex.description ? <p className="whitespace-pre-line text-[0.95rem] leading-[1.6] text-muted">{own.description(ex.description, ex.translations)}</p> : null}
        {onPick ? <button type="button" onClick={onPick} className={chosen ? `${QUIET} w-full` : PRIMARY}>{chosen ? t('build:gallery.unchoose') : t('build:gallery.choose')}</button> : null}
      </div>
    </Sheet>
  )
}

/** A missing exercise, made right where you build: its name, its load and its movement — the rest can wait for the exercise's page. */
function QuickCreate({ orgId, initialName, onCancel, onCreated }: { orgId: string; initialName: string; onCancel: () => void; onCreated: (ex: Exercise) => void }) {
  const { t } = useTranslation(['build', 'exercises', 'common'])
  const create = useCreateExercise(orgId)
  const [name, setName] = useState(initialName)
  const [load, setLoad] = useState<LoadType>('weight')
  const [movement, setMovement] = useState<MovementPattern>('other')
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) { setError(t('exercises:errors.invalidName')); return }
    setError(null)
    try {
      onCreated(await create.mutateAsync({ name: name.trim(), load_type: load, movement_pattern: movement }))
    } catch (err) {
      setError(apiErrorText(err))
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate data-testid="quick-create">
      <div>
        <label htmlFor="qcName" className="mb-2 block text-[0.95rem] font-medium text-ink">{t('exercises:fields.name')}</label>
        <Input id="qcName" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoFocus className="!text-[16px]" />
        <p className="mt-2 text-[0.85rem] leading-[1.5] text-muted">{t('build:gallery.quickHint')}</p>
      </div>
      <div>
        <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('exercises:fields.loadType')}</p>
        <Pills label={t('exercises:fields.loadType')} options={LOAD_TYPES} value={load} onChange={setLoad} render={(v) => t(`exercises:loadType.${v}`)} />
      </div>
      <div>
        <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('exercises:fields.movementPattern')}</p>
        <Pills label={t('exercises:fields.movementPattern')} options={MOVEMENT_PATTERNS} value={movement} onChange={setMovement} render={(v) => t(`exercises:movement.${v}`)} />
      </div>
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
      <div className="space-y-2">
        <button type="submit" className={PRIMARY} disabled={create.isPending}>{t('build:gallery.createAndChoose')}</button>
        <button type="button" onClick={onCancel} className={`${QUIET} w-full`}>{t('common:actions.cancel')}</button>
      </div>
    </form>
  )
}

function FilterIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" />
    </svg>
  )
}
