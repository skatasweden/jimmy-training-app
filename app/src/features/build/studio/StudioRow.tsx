import { useEffect, useRef, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { WORKOUT_LIMITS, ZONE_LEVELS, type LoadKind } from '@/hooks/useWorkouts'
import type { CoachStep } from '@/hooks/useSessions'
import { emptySet, prescriptionFromDraft, summarizePrescription, VALUE_LOAD_KINDS, zoneOfDraft, type RowDraft, type SetDraft } from '@/lib/prescription'
import { guideChips } from '@/lib/coach'
import { breakAfterSlash } from '@/lib/text'
import type { FromState } from '@/components/ui/BackLink'
import { Input } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'
import { ZoneBars } from '@/components/ui/ZoneBars'
import { FACT } from '@/components/soft/soft'
import { ChevronDownIcon, CloseIcon, MoreIcon } from '@/features/train/session/icons'
import { PrescriptionEditor } from '../workouts/PrescriptionEditor'

/** What a click on a unit word or a warning puts the focus on once the row is open. */
export type FocusField = 'target' | 'load' | 'zone' | 'rest' | 'notes'

/** The compact line's inputs: 40px, pointer-first (spec 2026-12-18 §4.4), text stays 16px. */
const COMPACT = '!h-10 !py-0 !px-2.5'
/** Numbers stay with their words: the line breaks between groups, never inside one. */
const GROUP = 'inline-flex items-center gap-x-1.5 whitespace-nowrap'
/** A unit word that opens Mer on its kind pills. */
const UNIT = 'inline-flex min-h-[40px] items-center rounded-control px-1.5 text-[0.95rem] text-muted underline decoration-line decoration-dotted underline-offset-4 hover:text-ink hover:decoration-ink'
/** A row action: 36px quiet icon button inside a 40px target. */
const ACTION = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted transition-colors duration-200 hover:bg-paper-2 hover:text-ink'
const MENU_ITEM = 'inline-flex min-h-[36px] items-center rounded-full bg-paper-2 px-3.5 text-[0.88rem] font-medium text-ink hover:bg-paper-3 disabled:opacity-40'

export interface StudioRowProps {
  draft: RowDraft
  index: number
  count: number
  name: string
  image: string | null | undefined
  /** "A1", "A2" … */
  label: string | null
  /** The 3px green rail of a superset run. */
  inRun: boolean
  /** "Superset A · 4 varv" on the first row of a run. */
  caption: string | null
  selected: boolean
  expanded: boolean
  menuOpen: boolean
  /** Why Duplicera is off (the workout is full); null = it is on. */
  full: string | null
  error: string | null
  /** The coach script's step for this row's first set (last saved workout), for "Med dina värden". */
  step: CoachStep | null
  exerciseHref: string | null
  linkState: { from: FromState }
  /** A focus request for an open row (a unit word, a warning); `seq` makes a repeat request count. */
  focus: { field: FocusField | null; seq: number } | null
  onChange: (d: RowDraft) => void
  onSelect: (e: { shift: boolean; toggle: boolean }) => void
  onFocusRow: () => void
  onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void
  onExpand: (open: boolean, field?: FocusField) => void
  onMenu: (open: boolean) => void
  onSwap: () => void
  onSimilar: () => void
  onRemove: () => void
  onDuplicate: () => void
  onMove: (dir: -1 | 1) => void
}

/**
 * One row of the studio's middle (spec 2026-12-18 §6.2): the exercise and, on ONE wrapping line,
 * its numbers as 40px inputs — sets × target @ load · vila. Kinds are changed only in **Mer**,
 * which opens the full `PrescriptionEditor` inline (never a dialog). A row whose sets vary, or one
 * the API wrote in a shape the builder cannot express, shows its summary instead and opens Mer.
 * Typing goes through `onChange` (debounced save); everything structural is the pane's.
 */
export function StudioRow(p: StudioRowProps) {
  const { t, i18n } = useTranslation(['build', 'workouts', 'common'])
  const { draft: d } = p
  const expandedRef = useRef<HTMLDivElement>(null)
  const id = (s: string) => `studio-${d.key}-${s}`
  const of = (field: string) => `${field} · ${p.name}`

  // a focus request lands on the field it names once Mer has rendered
  useEffect(() => {
    if (!p.expanded || !p.focus) return
    const box = expandedRef.current
    if (!box) return
    const sel: Record<FocusField, string> = {
      target: `[aria-label="${t('workouts:rows.target')}"] button[aria-pressed="true"]`,
      load: `[aria-label="${t('workouts:rows.load')}"] button[aria-pressed="true"]`,
      zone: '[data-testid="zone-0"] button[aria-pressed="true"]',
      rest: `[id="row-${d.key}-rest"]`,
      notes: `[id="row-${d.key}-notes"]`,
    }
    const el = p.focus.field ? box.querySelector<HTMLElement>(sel[p.focus.field]) : null
    el?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.expanded, p.focus?.seq])

  function onRowClick(e: MouseEvent<HTMLDivElement>) {
    const el = e.target as HTMLElement
    if (el.closest('input,textarea,a,[role="group"],button:not([data-row-name])')) return
    p.onSelect({ shift: e.shiftKey, toggle: e.metaKey || e.ctrlKey })
    // the row's keys (↑/↓, Alt+↑/↓, Enter, Delete) live on its name button: a click on the body gives it the focus
    e.currentTarget.querySelector<HTMLElement>('[data-row-name]')?.focus({ preventScroll: true })
  }
  /** Shift-click selects rows, never the page's text between them. */
  function onRowMouseDown(e: MouseEvent<HTMLDivElement>) {
    if (e.shiftKey && !(e.target as HTMLElement).closest('input,textarea')) e.preventDefault()
  }
  function onFocus(e: FocusEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest('[data-row-name]')) return
    p.onFocusRow()
  }

  const guide = p.step ? guideChips(p.step, t, i18n.language) : []

  return (
    <div
      className={`group relative my-1 rounded-control border-l-[3px] py-2 pl-3 pr-1 transition-colors duration-150 ${p.inRun ? 'border-accent' : 'border-transparent'} ${p.selected ? 'bg-paper-2' : 'hover:bg-paper/60'}`}
      onClick={onRowClick}
      onMouseDown={onRowMouseDown}
      onFocus={onFocus}
      data-row-key={d.key}
      data-selected={p.selected || undefined}
      data-testid={`studio-row-${p.index}`}
    >
      <div className="flex gap-2.5">
        <span className="relative mt-0.5 shrink-0" aria-hidden="true">
          <span className="flex h-[50px] w-[40px] items-center justify-center overflow-hidden rounded-control bg-paper-2">
            {p.image ? <img src={p.image} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" /> : <span className="font-display text-[1.2rem] leading-none text-faint">{(p.name.trim()[0] ?? '·').toUpperCase()}</span>}
          </span>
          {p.label ? <span className="absolute -left-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-ink px-1 text-[0.7rem] font-semibold text-paper">{p.label}</span> : null}
        </span>

        <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] [grid-template-areas:'name_act'_'line_line'_'more_more'] gap-x-2">
          <div className="min-w-0 [grid-area:name]">
            {p.caption ? <p className="text-[0.8rem] font-semibold text-accent" data-testid={`superset-caption-${p.index}`}>{p.caption}</p> : null}
            <button
              type="button"
              data-row-name={d.key}
              onKeyDown={p.onKeyDown}
              aria-pressed={p.selected}
              className={`block min-h-[32px] max-w-full rounded-control text-left font-display text-[1.05rem] leading-[1.25] [overflow-wrap:anywhere] ${d.exercise?.deleted ? 'text-faint line-through' : 'text-ink'}`}
              data-testid={`row-name-${p.index}`}
            >
              {breakAfterSlash(p.name)}
            </button>
          </div>

          <div className="[grid-area:line] mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 tabular-nums text-[0.95rem]" data-testid={`compact-${p.index}`}>
            <CompactLine draft={d} error={p.error} onChange={p.onChange} onUnit={(field) => p.onExpand(true, field ?? undefined)} id={id} of={of} />
          </div>

          <div className="[grid-area:act] flex items-start">
            <span className={`flex transition-opacity duration-150 ${p.selected || p.menuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'}`}>
            <button type="button" onClick={p.onSwap} className={ACTION} aria-label={`${t('build:studio.row.swap')} · ${p.name}`} title={t('build:studio.row.swap')}><SwapIcon /></button>
            <button type="button" onClick={p.onSimilar} className={ACTION} aria-label={`${t('build:studio.row.similar')} · ${p.name}`} title={t('build:studio.row.similar')}><SimilarIcon /></button>
            <button type="button" onClick={() => p.onMenu(!p.menuOpen)} aria-expanded={p.menuOpen} className={ACTION} aria-label={t('build:studio.row.menu', { name: p.name })} title={t('build:studio.row.menu', { name: p.name })}><MoreIcon size={20} /></button>
            <button type="button" onClick={p.onRemove} className={ACTION} aria-label={`${t('build:studio.row.remove')} · ${p.name}`} title={t('build:studio.row.remove')}><CloseIcon size={18} /></button>
            </span>
            <button type="button" onClick={() => p.onExpand(!p.expanded)} aria-expanded={p.expanded} aria-controls={id('more')} className="ml-1 inline-flex min-h-[40px] items-center gap-1 rounded-full px-3 text-[0.9rem] font-medium text-ink hover:bg-paper-3" data-testid={`row-more-${p.index}`}>
              {p.expanded ? t('build:studio.row.less') : t('build:studio.row.more')}
              <ChevronDownIcon size={16} className={p.expanded ? 'rotate-180' : ''} />
            </button>
          </div>

          <div className="[grid-area:more] min-w-0">
            {p.error ? <p role="alert" className="mt-1 text-[0.85rem] text-danger">{p.error}</p> : null}
            {p.menuOpen ? (
              <div className="mt-2 flex flex-wrap gap-2" data-testid={`row-menu-${p.index}`}>
                {p.exerciseHref ? <Link to={p.exerciseHref} state={p.linkState} className={MENU_ITEM}>{t('build:rows.openExercise')}</Link> : null}
                <button type="button" className={MENU_ITEM} onClick={p.onDuplicate} disabled={!!p.full} title={p.full ?? undefined}>{t('build:studio.row.duplicate')}</button>
                <button type="button" className={MENU_ITEM} onClick={() => p.onMove(-1)} disabled={p.index === 0}>↑ {t('workouts:rows.moveUp')}</button>
                <button type="button" className={MENU_ITEM} onClick={() => p.onMove(1)} disabled={p.index === p.count - 1}>↓ {t('workouts:rows.moveDown')}</button>
              </div>
            ) : null}
            {p.expanded ? (
              <div ref={expandedRef} id={id('more')} className="mt-3 space-y-6 rounded-control bg-surface p-4" data-testid={`row-expanded-${p.index}`}>
                {guide.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 tabular-nums" data-testid={`row-guide-${p.index}`}>
                    <span className="text-[0.85rem] font-medium text-muted">{t('build:studio.row.guide')}</span>
                    {guide.map((g) => <span key={g} className={FACT}>{g}</span>)}
                  </div>
                ) : null}
                <PrescriptionEditor draft={d} onChange={p.onChange} error={p.error} />
                <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                  <div>
                    <label htmlFor={id('superset')} className="mb-2 block text-[0.95rem] font-medium text-ink">{t('workouts:rows.superset')}</label>
                    <Input id={id('superset')} maxLength={8} className="w-[120px] font-mono uppercase" value={d.superset_group} onChange={(e) => p.onChange({ ...d, superset_group: e.target.value.toUpperCase() })} />
                  </div>
                  <p className="max-w-[46ch] pb-2 text-[0.85rem] leading-[1.5] text-muted">{t('workouts:rows.supersetHint')}</p>
                </div>
                {p.exerciseHref ? <Link to={p.exerciseHref} state={p.linkState} className="inline-flex min-h-[40px] items-center text-[0.9rem] font-medium text-accent underline underline-offset-4">{t('build:rows.openExercise')}</Link> : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}

/** The words for a load on the line: before the number for RPE/RIR ("RPE 8"), after it for the rest ("80 kg"). */
const LOAD_BEFORE: readonly LoadKind[] = ['rpe', 'rir']

/** One line of numbers for a row: the shape follows the draft (spec §6.2 table). */
function CompactLine({ draft: d, error, onChange, onUnit, id, of }: {
  draft: RowDraft
  error: string | null
  onChange: (d: RowDraft) => void
  onUnit: (field: FocusField | null) => void
  id: (s: string) => string
  of: (field: string) => string
}) {
  const { t } = useTranslation(['build', 'workouts'])
  const tt = (key: string, opts?: Record<string, unknown>) => String(t(key, opts as never))

  if (d.raw || !d.uniform) {
    return (
      <button type="button" onClick={() => onUnit(null)} className="inline-flex min-h-[40px] min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-left" data-testid="row-summary">
        <span className="text-[0.95rem] text-ink">{summarizePrescription(prescriptionFromDraft(d), tt)}</span>
        <span className={FACT}>{d.raw ? t('build:studio.row.api') : t('build:studio.row.varied')}</span>
      </button>
    )
  }

  const s = d.sets[0] ?? emptySet()
  const patchSet = (patch: Partial<SetDraft>) => onChange({ ...d, sets: [{ ...s, ...patch }, ...d.sets.slice(1)] })
  function setCount(raw: string) {
    const n = Math.max(0, Math.min(WORKOUT_LIMITS.setsMax, Math.round(Number(raw) || 0)))
    const sets = [...d.sets]
    while (sets.length < n) sets.push({ ...(sets[sets.length - 1] ?? emptySet()) })
    onChange({ ...d, set_count: n, sets: sets.slice(0, Math.max(n, 1)) })
  }
  // A uniform row's sets share one rest; when they carry it themselves (written through the API),
  // that is the rest the coach counts (set.rest_s ?? prescription.rest_s) — shown and edited on all sets.
  const perSetRest = s.rest !== ''
  const rest = perSetRest ? s.rest : d.rest_s
  const onRest = (v: string) => onChange(perSetRest ? { ...d, sets: d.sets.map((x) => ({ ...x, rest: v })) } : { ...d, rest_s: v })
  const restBad = error !== null && rest.trim() !== '' && !/^\d+$/.test(rest.trim())
  const unitOfTarget = t(`build:studio.row.unit.${d.target_kind}`)
  const loadWord = t(`build:studio.row.load.${d.load_kind}`)

  let load: ReactNode = null
  if (d.load_kind === 'percent_rm') {
    load = (
      <>
        <NumberInput id={id('load')} mode="decimal" widthClass="w-[72px]" className={COMPACT} maxLength={7} value={s.load} onChange={(e) => patchSet({ load: e.target.value })} aria-label={of(t('workouts:load.percent_rm'))} placeholder="–" />
        <button type="button" className={UNIT} onClick={() => onUnit('load')}>{t('build:studio.row.percentOf')}</button>
        <NumberInput id={id('rm')} mode="numeric" widthClass="w-[48px]" className={COMPACT} maxLength={2} value={d.rm_reps} onChange={(e) => onChange({ ...d, rm_reps: e.target.value })} aria-label={of(t('workouts:rows.rmReps'))} />
        <span className="text-muted">{t('build:studio.row.rmSuffix')}</span>
      </>
    )
  } else if (d.load_kind === 'zone') {
    const z = zoneOfDraft(s.load)
    load = (
      <button type="button" className={`${UNIT} gap-1.5 !text-ink`} onClick={() => onUnit('zone')}>
        <ZoneBars zone={z} size={16} className="text-accent" />
        {t(`workouts:zone.${ZONE_LEVELS[z - 1]}`)}
      </button>
    )
  } else if (d.load_kind === 'free') {
    load = <Input id={id('load')} maxLength={80} className={`${COMPACT} !w-[160px]`} value={d.load_text} onChange={(e) => onChange({ ...d, load_text: e.target.value })} aria-label={of(t('workouts:rows.loadText'))} placeholder={t('workouts:load.free')} />
  } else if (VALUE_LOAD_KINDS.includes(d.load_kind)) {
    const input = <NumberInput id={id('load')} mode="decimal" widthClass="w-[72px]" className={COMPACT} maxLength={7} value={s.load} onChange={(e) => patchSet({ load: e.target.value })} aria-label={of(t(`workouts:load.${d.load_kind}`))} placeholder="–" />
    const word = <button type="button" className={UNIT} onClick={() => onUnit('load')}>{loadWord}</button>
    load = LOAD_BEFORE.includes(d.load_kind) ? <>{word}{input}</> : <>{input}{word}</>
  } else {
    load = <button type="button" className={UNIT} onClick={() => onUnit('load')}>{loadWord}</button>
  }

  return (
    <>
      <span className={GROUP}>
        <NumberInput id={id('sets')} mode="numeric" widthClass="w-[56px]" className={COMPACT} maxLength={2} value={d.set_count ? String(d.set_count) : ''} onChange={(e) => setCount(e.target.value)} aria-label={of(t('workouts:rows.setCount'))} invalid={error !== null && d.set_count < 1} />
        <span className="text-muted">{t('build:studio.row.setsTimes')}</span>
      </span>
      <span className={GROUP}>
        <NumberInput id={id('target')} mode="numeric" widthClass="w-[64px]" className={COMPACT} maxLength={7} value={s.value} onChange={(e) => patchSet({ value: e.target.value })} aria-label={of(t(`workouts:target.${d.target_kind}`))} invalid={error !== null && !s.value.trim()} />
        {d.target_kind === 'reps_range' ? (
          <>
            <span className="text-muted">–</span>
            <NumberInput id={id('max')} mode="numeric" widthClass="w-[64px]" className={COMPACT} maxLength={3} value={s.max} onChange={(e) => patchSet({ max: e.target.value })} aria-label={of(t('workouts:target.max'))} invalid={error !== null && !s.max.trim()} />
          </>
        ) : null}
        <button type="button" className={UNIT} onClick={() => onUnit('target')}>{unitOfTarget}</button>
      </span>
      <span className={GROUP}>
        <span className="text-muted">@</span>
        {load}
      </span>
      <span className={GROUP}>
        <span className="text-muted">· {t('build:studio.row.rest')}</span>
        <NumberInput id={id('rest')} mode="numeric" widthClass="w-[64px]" className={COMPACT} maxLength={4} value={rest} onChange={(e) => onRest(e.target.value)} aria-label={of(t('workouts:rows.rest'))} placeholder="–" invalid={restBad} />
        <span className="text-muted">s</span>
      </span>
    </>
  )
}

/** ⇄ — swap the exercise. */
function SwapIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8h14M14.5 4.5 18 8l-3.5 3.5M20 16H6M9.5 12.5 6 16l3.5 3.5" />
    </svg>
  )
}

/** ≈ — find similar exercises. */
function SimilarIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" aria-hidden="true">
      <path d="M4 9.5c2.7-2.6 5.3-2.6 8 0s5.3 2.6 8 0M4 15c2.7-2.6 5.3-2.6 8 0s5.3 2.6 8 0" />
    </svg>
  )
}
