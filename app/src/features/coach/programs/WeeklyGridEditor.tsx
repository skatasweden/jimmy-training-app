import { Fragment, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PROGRAM_LIMITS } from '@/hooks/usePrograms'
import type { WorkoutSummary } from '@/hooks/useWorkouts'
import type { FromState } from '@/components/ui/BackLink'
import { cellKey, dayTitle, groupByCell, maxPlannedWeek, newRestDraft, newWorkoutDraft, WEEKDAYS, type DayDraft } from '@/lib/program-days'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { ChipGroup } from '@/components/ui/ChipGroup'
import { NumberInput } from '@/components/ui/NumberInput'
import { DayFields } from './DayFields'
import { WorkoutPicker } from './WorkoutPicker'
import { useContentName } from '@/hooks/useContentName'

type Cell = { week_number: number; weekday: number }
const WEEKDAY_KEYS = WEEKDAYS.map(String) as unknown as readonly ('1' | '2' | '3' | '4' | '5' | '6' | '7')[]

/**
 * The weekly-mode editor: a week × ISO-weekday grid of hairline cells (DESIGN_SYSTEM "weekly
 * programs render as a week × weekday grid"). Each cell lists its days in slot order; "+" opens
 * the inline WorkoutPicker for that cell (or adds a rest marker); tapping a day opens the inline
 * day editor under that week (label / notes / valfritt · move to week/weekday · order in the cell
 * · remove). "Lägg till vecka" / "Ta bort sista veckan" drive `lengthWeeks` (the last week must be
 * empty to be removed — the server refuses a shrink below a planned week anyway). From `md` the
 * grid is 7 columns; below it every week stacks as weekday rows — never a horizontal page scroll.
 * Controlled: array order inside a cell IS the slot order (server D4).
 */
export function WeeklyGridEditor({
  orgId,
  drafts,
  onChange,
  lengthWeeks,
  onLengthWeeks,
  errors = {},
  workoutHref,
  linkState,
}: {
  orgId: string
  drafts: DayDraft[]
  onChange: (next: DayDraft[], opts?: { structural?: boolean }) => void
  lengthWeeks: number
  onLengthWeeks: (n: number) => void
  errors?: Record<string, string>
  /** Drill-down (spec 2026-08-28 D2): the workout name in the day editor links to its editor. */
  workoutHref?: (workoutId: string) => string
  /** Router state for the drill-down link so the workout editor can point back here. */
  linkState?: { from: FromState }
}) {
  const { t } = useTranslation(['programs', 'common'])
  const [pickingCell, setPickingCell] = useState<Cell | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const byCell = groupByCell(drafts)
  const weeks = Array.from({ length: Math.max(1, lengthWeeks) }, (_, i) => i + 1)
  const selected = selectedKey ? drafts.find((d) => d.key === selectedKey) ?? null : null
  const lastWeekEmpty = maxPlannedWeek(drafts) < lengthWeeks
  const wdName = (wd: number) => t(`programs:weekday.${wd}`)
  const cellName = (c: Cell) => t('programs:week.cell', { week: c.week_number, weekday: wdName(c.weekday) })

  function openPicker(cell: Cell) {
    setSelectedKey(null)
    setPickingCell(cell)
  }
  function select(key: string) {
    setPickingCell(null)
    setSelectedKey((k) => (k === key ? null : key))
  }
  function addWorkout(w: WorkoutSummary) {
    if (!pickingCell) return
    onChange([...drafts, newWorkoutDraft(w, pickingCell)], { structural: true })
    setPickingCell(null)
  }
  function addRest() {
    if (!pickingCell) return
    const d = newRestDraft(t('programs:days.rest'), pickingCell)
    onChange([...drafts, d], { structural: true })
    setPickingCell(null)
    setSelectedKey(d.key)
  }
  function patch(key: string, d: DayDraft) {
    onChange(drafts.map((x) => (x.key === key ? d : x)))
  }
  /** Move to another cell: the day leaves its old cell and becomes the LAST slot of the new one (append). */
  function moveToCell(key: string, cell: Cell) {
    const d = drafts.find((x) => x.key === key)
    if (!d) return
    if (d.week_number === cell.week_number && d.weekday === cell.weekday) return
    onChange([...drafts.filter((x) => x.key !== key), { ...d, week_number: cell.week_number, weekday: cell.weekday }], { structural: true })
  }
  /** Swap with the previous/next day inside the same cell (slot order). */
  function moveInCell(key: string, dir: -1 | 1) {
    const d = drafts.find((x) => x.key === key)
    if (!d || d.week_number === null || d.weekday === null) return
    const members = byCell.get(cellKey(d.week_number, d.weekday)) ?? []
    const pos = members.findIndex((x) => x.key === key)
    const other = members[pos + dir]
    if (!other) return
    const i = drafts.findIndex((x) => x.key === key)
    const j = drafts.findIndex((x) => x.key === other.key)
    const next = [...drafts]
    next[i] = other
    next[j] = d
    onChange(next, { structural: true })
  }
  function remove(key: string) {
    onChange(drafts.filter((d) => d.key !== key), { structural: true })
    if (selectedKey === key) setSelectedKey(null)
  }
  function addWeek() {
    if (lengthWeeks < PROGRAM_LIMITS.lengthWeeksMax) onLengthWeeks(lengthWeeks + 1)
  }
  function removeLastWeek() {
    if (lengthWeeks > PROGRAM_LIMITS.lengthWeeksMin && lastWeekEmpty) onLengthWeeks(lengthWeeks - 1)
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="eyebrow">{t('programs:editor.sectionWeeks')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="ghost" onClick={removeLastWeek} disabled={lengthWeeks <= PROGRAM_LIMITS.lengthWeeksMin || !lastWeekEmpty} title={!lastWeekEmpty ? t('programs:week.removeLastHint') : undefined}>
            {t('programs:week.removeLast')}
          </Button>
          <Button type="button" variant="ghost" onClick={addWeek} disabled={lengthWeeks >= PROGRAM_LIMITS.lengthWeeksMax}>{t('programs:week.add')}</Button>
        </div>
      </div>

      <div className="border-t border-line" data-testid="weekly-grid">
        {/* weekday header (md+) */}
        <div className="hidden md:grid md:grid-cols-[88px_repeat(7,minmax(0,1fr))] border-b border-line">
          <div />
          {WEEKDAYS.map((wd) => (
            <div key={wd} className="px-2 py-2 font-mono text-[0.68rem] uppercase tracking-[0.14em] text-faint border-l border-line">{t(`programs:weekdayShort.${wd}`)}</div>
          ))}
        </div>

        {weeks.map((week) => {
          const pickingHere = pickingCell?.week_number === week
          const selectedHere = selected?.week_number === week
          return (
            <Fragment key={week}>
              <div className="grid grid-cols-1 md:grid-cols-[88px_repeat(7,minmax(0,1fr))] border-b border-line" data-testid={`week-${week}`}>
                <div className="px-2 py-3 md:py-2 font-mono text-[0.72rem] uppercase tracking-[0.12em] text-ink whitespace-nowrap">{t('programs:week.title', { n: week })}</div>
                {WEEKDAYS.map((wd) => {
                  const cell: Cell = { week_number: week, weekday: wd }
                  const items = byCell.get(cellKey(week, wd)) ?? []
                  const isPicking = pickingCell?.week_number === week && pickingCell.weekday === wd
                  return (
                    <div key={wd} className={`md:border-l border-line px-2 py-2 md:min-h-[96px] flex md:flex-col gap-2 items-start ${isPicking ? 'bg-paper-2' : ''}`} data-testid={`cell-${week}-${wd}`}>
                      <span className="md:hidden font-mono text-[0.68rem] uppercase tracking-[0.14em] text-faint w-[44px] shrink-0 pt-[10px]">{t(`programs:weekdayShort.${wd}`)}</span>
                      <div className="flex flex-wrap md:flex-col gap-1.5 flex-1 min-w-0 w-full">
                        {items.map((d) => {
                          const on = selectedKey === d.key
                          const err = !!errors[d.key]
                          return (
                            <button
                              key={d.key}
                              type="button"
                              onClick={() => select(d.key)}
                              aria-pressed={on}
                              title={dayTitle(d, t('programs:days.rest'))}
                              className={`max-w-full text-left rounded border px-2 py-[6px] text-[0.85rem] leading-[1.3] transition-colors duration-[250ms] cursor-pointer [touch-action:manipulation] min-h-[36px] ${
                                on ? 'bg-ink text-paper border-ink' : err ? 'border-danger text-danger' : d.workout ? 'border-line text-ink hover:border-ink' : 'border-line-soft text-muted hover:border-ink'
                              } ${d.workout?.deleted ? 'line-through' : ''}`}
                            >
                              <span className="block truncate">{dayTitle(d, t('programs:days.rest'))}</span>
                              {d.is_optional ? <span className="block font-mono text-[0.62rem] uppercase tracking-[0.12em] opacity-70">{t('programs:days.optionalBadge')}</span> : null}
                            </button>
                          )
                        })}
                        <button
                          type="button"
                          onClick={() => openPicker(cell)}
                          aria-label={t('programs:days.addToCell', { cell: cellName(cell) })}
                          className="self-start min-h-[32px] min-w-[32px] rounded border border-dashed border-line text-faint hover:text-ink hover:border-ink cursor-pointer [touch-action:manipulation] text-[1rem] leading-none"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
              {pickingHere && pickingCell ? (
                <div className="border-b border-line py-4">
                  <WorkoutPicker orgId={orgId} title={t('programs:days.addToCell', { cell: cellName(pickingCell) })} onPick={addWorkout} onRest={addRest} onClose={() => setPickingCell(null)} />
                </div>
              ) : null}
              {selectedHere && selected ? (
                <div className="border-b border-line py-5" data-testid="day-editor">
                  <DayEditor
                    key={selected.key}
                    draft={selected}
                    lengthWeeks={lengthWeeks}
                    error={errors[selected.key]}
                    workoutHref={workoutHref}
                    linkState={linkState}
                    onChange={(d) => patch(selected.key, d)}
                    onMoveToCell={(c) => moveToCell(selected.key, c)}
                    onMoveInCell={(dir) => moveInCell(selected.key, dir)}
                    onRemove={() => remove(selected.key)}
                    onClose={() => setSelectedKey(null)}
                  />
                </div>
              ) : null}
            </Fragment>
          )
        })}
      </div>
    </section>
  )
}

function DayEditor({
  draft,
  lengthWeeks,
  error,
  workoutHref,
  linkState,
  onChange,
  onMoveToCell,
  onMoveInCell,
  onRemove,
  onClose,
}: {
  draft: DayDraft
  lengthWeeks: number
  error?: string
  workoutHref?: (workoutId: string) => string
  linkState?: { from: FromState }
  onChange: (d: DayDraft) => void
  onMoveToCell: (c: Cell) => void
  onMoveInCell: (dir: -1 | 1) => void
  onRemove: () => void
  onClose: () => void
}) {
  const names = useContentName()
  const { t } = useTranslation(['programs', 'common'])
  const [weekText, setWeekText] = useState(String(draft.week_number ?? 1))
  const week = draft.week_number ?? 1
  const weekday = draft.weekday ?? 1
  const meta: string[] = []
  if (draft.workout) {
    meta.push(t('programs:days.exercises', { count: draft.workout.exercise_count }))
    if (draft.workout.est_duration_min) meta.push(t('programs:days.minutes', { n: draft.workout.est_duration_min }))
  }

  function commitWeek(raw: string) {
    const n = Math.round(Number(raw.trim()))
    if (!Number.isFinite(n) || n < 1 || n > lengthWeeks) {
      setWeekText(String(week))
      return
    }
    setWeekText(String(n))
    if (n !== week) onMoveToCell({ week_number: n, weekday })
  }

  return (
    <div className="space-y-5 max-w-[720px]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {workoutHref && draft.workout && !draft.workout.deleted ? (
              <Link
                to={workoutHref(draft.workout.id)}
                state={linkState}
                className="font-display text-[1.15rem] leading-[1.15] text-ink underline-offset-4 decoration-line hover:underline"
              >
                {names.workout(draft.workout)}
              </Link>
            ) : (
              <span className={`font-display text-[1.15rem] leading-[1.15] ${draft.workout?.deleted ? 'text-faint line-through' : 'text-ink'}`}>{draft.workout?.name ?? t('programs:days.rest')}</span>
            )}
            {!draft.workout ? <Badge variant="faint">{t('programs:days.restBadge')}</Badge> : null}
            {draft.workout?.deleted ? <Badge variant="faint">{t('programs:days.deletedWorkout')}</Badge> : null}
          </div>
          {meta.length > 0 ? <p className="font-mono text-[0.85rem] tracking-[0.02em] text-muted mt-1">{meta.join(' · ')}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => onMoveInCell(-1)} aria-label={t('programs:days.moveUp')} className="min-h-[36px] min-w-[36px] rounded border border-line text-ink hover:border-ink cursor-pointer [touch-action:manipulation]">↑</button>
          <button type="button" onClick={() => onMoveInCell(1)} aria-label={t('programs:days.moveDown')} className="min-h-[36px] min-w-[36px] rounded border border-line text-ink hover:border-ink cursor-pointer [touch-action:manipulation]">↓</button>
          <button type="button" onClick={onRemove} aria-label={t('programs:days.remove')} className="min-h-[36px] min-w-[36px] rounded border border-line text-muted hover:text-danger hover:border-danger cursor-pointer [touch-action:manipulation]">×</button>
          <Button type="button" variant="ghost" onClick={onClose}>{t('programs:days.collapse')}</Button>
        </div>
      </div>

      <div className="grid gap-5 md:grid-cols-[120px_1fr]">
        <div className="block">
          <label htmlFor={`day-${draft.key}-week`} className="eyebrow eyebrow--faint mb-2 block">{t('programs:days.week')}</label>
          <NumberInput id={`day-${draft.key}-week`} mode="numeric" maxLength={2} value={weekText} onChange={(e) => setWeekText(e.target.value)} onBlur={(e) => commitWeek(e.target.value)} />
        </div>
        <div className="block">
          <span className="eyebrow eyebrow--faint mb-2 block">{t('programs:days.weekday')}</span>
          <ChipGroup
            options={WEEKDAY_KEYS}
            value={String(weekday) as (typeof WEEKDAY_KEYS)[number]}
            onChange={(v) => { if (v) onMoveToCell({ week_number: week, weekday: Number(v) }) }}
            label={t('programs:days.weekday')}
            allowEmpty={false}
            render={(v) => t(`programs:weekdayShort.${v}`)}
          />
        </div>
      </div>

      <DayFields draft={draft} onChange={onChange} error={error} />
    </div>
  )
}
