import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PROGRAM_LIMITS } from '@/hooks/usePrograms'
import { useDuplicateWorkout, type WorkoutSummary } from '@/hooks/useWorkouts'
import { apiErrorText } from '@/lib/api-errors'
import type { FromState } from '@/components/ui/BackLink'
import { canAddDays, cellKey, copyWeek, dayTitle, duplicateDay, followAdoptedKey, groupByCell, maxPlannedWeek, newRestDraft, newWorkoutDraft, WEEKDAYS, weekDays, type DayDraft, type DayWorkoutRef } from '@/lib/program-days'
import { Pills } from '@/components/ui/Pills'
import { Sheet } from '@/components/ui/Sheet'
import { PRIMARY, QUIET, QUIET_SMALL } from '@/components/soft/soft'
import { PlusIcon } from '@/features/train/session/icons'
import { SectionHead } from '../ui'
import { NumberInput } from '@/components/ui/NumberInput'
import { DayFields } from './DayFields'
import { WorkoutPicker } from './WorkoutPicker'
import { CopyIcon, DuplicateWeekSheet, type DuplicateWeekChoice } from './DuplicateWeekSheet'
import { useContentName } from '@/hooks/useContentName'

type Cell = { week_number: number; weekday: number }
const WEEKDAY_KEYS = WEEKDAYS.map(String) as unknown as readonly ('1' | '2' | '3' | '4' | '5' | '6' | '7')[]

/**
 * The weekly-mode editor: a week × ISO-weekday grid of hairline cells (DESIGN_SYSTEM "weekly
 * programs render as a week × weekday grid"). Each cell lists its days in slot order; "+" opens
 * the inline WorkoutPicker for that cell (or adds a rest marker); tapping a day opens the inline
 * day editor under that week (label / notes / valfritt · move to week/weekday · order in the cell
 * · duplicate · remove). Each week has a Duplicera veckan pill (`DuplicateWeekSheet`). "Lägg
 * till vecka" / "Ta bort sista veckan" drive `lengthWeeks` (the last week must be empty to be
 * removed — the server refuses a shrink below a planned week anyway). From `md` the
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
  // A new day's save swaps its key for the server id: the open sheet follows it instead of closing.
  const [seen, setSeen] = useState(drafts)
  if (seen !== drafts) {
    setSeen(drafts)
    const k = followAdoptedKey(seen, drafts, selectedKey)
    if (k !== selectedKey) setSelectedKey(k)
  }
  const [dupWeek, setDupWeek] = useState<number | null>(null)
  const [dupProgress, setDupProgress] = useState<{ done: number; total: number } | null>(null)
  const [dupError, setDupError] = useState<string | null>(null)
  const duplicateWorkout = useDuplicateWorkout(orgId)
  // The own-copies flow awaits several calls: it finishes on the editor's LATEST drafts and
  // callbacks (a save may have adopted ids meanwhile), and not at all once the grid is gone.
  const live = useRef({ drafts, lengthWeeks, onChange, onLengthWeeks })
  useLayoutEffect(() => { live.current = { drafts, lengthWeeks, onChange, onLengthWeeks } })
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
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
  /** Duplicera dagen (spec 2026-12-18 §8.4): the copy is the next slot of the same cell and its sheet opens. */
  function duplicate(key: string) {
    const i = drafts.findIndex((d) => d.key === key)
    if (i < 0 || !canAddDays(drafts, 1)) return
    const next = duplicateDay(drafts, key)
    onChange(next, { structural: true })
    setSelectedKey(next[i + 1]!.key)
  }
  function remove(key: string) {
    onChange(drafts.filter((d) => d.key !== key), { structural: true })
    if (selectedKey === key) setSelectedKey(null)
  }
  /**
   * Duplicera veckan (spec 2026-12-18 §8.4): a new target week grows the program FIRST, then the
   * copies go in as one structural change (the editor's days engine flushes the meta before the
   * days PUT, so the server already knows the new week).
   *
   * With own copies: every distinct live workout of the week is duplicated first, one call at a
   * time (`POST …/workouts/:id/duplicate`, the existing endpoint); the copies then replace the
   * workout refs of the new days. A failure stops the flow and changes NO day — the copies made
   * so far stay among the workouts (named "… (kopia)") and the sheet says so.
   */
  async function confirmDuplicateWeek(from: number, { to, mode, ownCopies }: DuplicateWeekChoice) {
    setDupError(null)
    let remap: ((w: DayWorkoutRef) => DayWorkoutRef) | undefined
    if (ownCopies) {
      const ids = [...new Set(weekDays(live.current.drafts, from).flatMap((d) => (d.workout && !d.workout.deleted ? [d.workout.id] : [])))]
      const copies = new Map<string, DayWorkoutRef>()
      for (const [i, id] of ids.entries()) {
        setDupProgress({ done: i + 1, total: ids.length })
        try {
          const w = await duplicateWorkout.mutateAsync(id)
          copies.set(id, { id: w.id, name: w.name, est_duration_min: w.est_duration_min, exercise_count: w.rows.length, deleted: false })
        } catch (err) {
          if (!mounted.current) return
          setDupProgress(null)
          const what = i > 0 ? t('build:programs.partialError', { done: i, total: ids.length }) : t('build:programs.copyFailed')
          setDupError(`${what} ${apiErrorText(err)}`)
          return
        }
        if (!mounted.current) return
      }
      setDupProgress(null)
      remap = (w) => copies.get(w.id) ?? w
    }
    const cur = live.current
    if (to > cur.lengthWeeks) cur.onLengthWeeks(to)
    cur.onChange(copyWeek(cur.drafts, from, to, mode, remap), { structural: true })
    setDupWeek(null)
  }
  function closeDuplicateWeek() {
    setDupWeek(null)
    setDupError(null)
  }
  function addWeek() {
    if (lengthWeeks < PROGRAM_LIMITS.lengthWeeksMax) onLengthWeeks(lengthWeeks + 1)
  }
  function removeLastWeek() {
    if (lengthWeeks > PROGRAM_LIMITS.lengthWeeksMin && lastWeekEmpty) onLengthWeeks(lengthWeeks - 1)
  }

  const weekStep = 'flex h-11 min-w-11 items-center justify-center rounded-full bg-paper-2 px-3 text-[0.9rem] font-medium text-ink active:scale-[0.97] disabled:opacity-40 [touch-action:manipulation]'
  return (
    <section className="space-y-3" aria-labelledby="pgWeeks">
      <SectionHead
        id="pgWeeks"
        title={t('programs:editor.sectionWeeks')}
        action={
          <div className="flex items-center gap-2">
            <button type="button" className={weekStep} onClick={removeLastWeek} disabled={lengthWeeks <= PROGRAM_LIMITS.lengthWeeksMin || !lastWeekEmpty} title={!lastWeekEmpty ? t('programs:week.removeLastHint') : undefined} aria-label={t('programs:week.removeLast')}>−</button>
            <span className="min-w-[4.5rem] text-center text-[0.9rem] font-medium tabular-nums text-ink">{t('build:days.weeks', { count: lengthWeeks })}</span>
            <button type="button" className={weekStep} onClick={addWeek} disabled={lengthWeeks >= PROGRAM_LIMITS.lengthWeeksMax} aria-label={t('programs:week.add')}>+</button>
          </div>
        }
      />

      <div className="space-y-4 md:space-y-0 md:overflow-hidden md:rounded-card md:bg-surface md:shadow-card" data-testid="weekly-grid">
        {/* weekday header (md+) */}
        <div className="hidden md:grid md:grid-cols-[88px_repeat(7,minmax(0,1fr))] border-b border-line-soft">
          <div />
          {WEEKDAYS.map((wd) => (
            <div key={wd} className="px-2 py-3 text-[0.8rem] font-medium text-muted border-l border-line-soft">{t(`programs:weekdayShort.${wd}`)}</div>
          ))}
        </div>

        {weeks.map((week) => (
          <div key={week} className="overflow-hidden rounded-card bg-surface shadow-card md:rounded-none md:bg-transparent md:shadow-none md:grid md:grid-cols-[88px_repeat(7,minmax(0,1fr))] md:border-b md:border-line-soft md:last:border-b-0" data-testid={`week-${week}`}>
            <div className="flex items-center justify-between gap-3 px-5 pb-1 pt-3 md:flex-col md:items-start md:justify-start md:gap-2 md:px-3 md:py-3">
              <span className="min-w-0 font-display text-[1.15rem] leading-none text-ink md:text-[0.95rem]">{t('programs:week.title', { n: week })}</span>
              {/* the 88px week cell at md+ has room for the icon only; the name is the aria-label */}
              <button
                type="button"
                onClick={() => { setSelectedKey(null); setPickingCell(null); setDupError(null); setDupWeek(week) }}
                disabled={!drafts.some((d) => d.week_number === week)}
                aria-label={t('build:programs.duplicateWeekTitle', { n: week })}
                title={drafts.some((d) => d.week_number === week) ? t('build:programs.duplicateWeekTitle', { n: week }) : t('build:programs.emptyWeek')}
                aria-haspopup="dialog"
                className={`${QUIET_SMALL} shrink-0 whitespace-nowrap md:w-11 md:px-0`}
              >
                <CopyIcon size={18} />
                <span className="md:hidden">{t('build:programs.duplicateWeek')}</span>
              </button>
            </div>
            {WEEKDAYS.map((wd) => {
              const cell: Cell = { week_number: week, weekday: wd }
              const items = byCell.get(cellKey(week, wd)) ?? []
              return (
                <div key={wd} className="flex items-start gap-2 border-t border-line-soft px-5 py-2.5 first-of-type:border-t-0 md:min-h-[104px] md:flex-col md:border-l md:border-t-0 md:px-2" data-testid={`cell-${week}-${wd}`}>
                  <span className="w-[40px] shrink-0 pt-[11px] text-[0.85rem] font-medium text-muted md:hidden">{t(`programs:weekdayShort.${wd}`)}</span>
                  <div className="flex min-w-0 w-full flex-1 flex-wrap gap-1.5 md:flex-col">
                    {items.map((d) => {
                      const err = !!errors[d.key]
                      return (
                        <button
                          key={d.key}
                          type="button"
                          onClick={() => select(d.key)}
                          aria-pressed={selectedKey === d.key}
                          aria-haspopup="dialog"
                          title={dayTitle(d, t('programs:days.rest'))}
                          className={`min-h-[40px] max-w-full rounded-full px-3.5 py-2 text-left text-[0.88rem] font-medium leading-[1.25] [touch-action:manipulation] active:scale-[0.97] md:rounded-control md:px-2.5 ${
                            err ? 'bg-danger/10 text-danger' : d.workout ? 'bg-accent-tint text-accent' : 'bg-rest text-rest-ink'
                          } ${d.workout?.deleted ? 'line-through' : ''}`}
                        >
                          <span className="block truncate">{dayTitle(d, t('programs:days.rest'))}</span>
                          {d.is_optional ? <span className="block text-[0.72rem] font-normal opacity-75">{t('programs:days.optionalBadge')}</span> : null}
                        </button>
                      )
                    })}
                    <button
                      type="button"
                      onClick={() => openPicker(cell)}
                      aria-label={t('programs:days.addToCell', { cell: cellName(cell) })}
                      className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-dashed border-line text-faint transition-colors duration-150 hover:border-ink hover:text-ink [touch-action:manipulation]"
                    >
                      <PlusIcon size={16} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        ))}
      </div>

      {pickingCell ? createPortal(
        <Sheet label={upperFirst(t('programs:days.addToCell', { cell: cellName(pickingCell) }))} closeLabel={t('common:actions.close')} onClose={() => setPickingCell(null)}>
          <div className="mt-3"><WorkoutPicker orgId={orgId} onPick={addWorkout} onRest={addRest} /></div>
        </Sheet>,
        document.body,
      ) : null}
      {dupWeek !== null ? (
        <DuplicateWeekSheet
          week={dupWeek}
          lengthWeeks={lengthWeeks}
          drafts={drafts}
          onCancel={closeDuplicateWeek}
          onConfirm={(choice) => { void confirmDuplicateWeek(dupWeek, choice) }}
          busyLabel={dupProgress ? t('build:programs.copying', dupProgress) : null}
          error={dupError}
        />
      ) : null}
      {selected ? createPortal(
        <Sheet label={upperFirst(cellName({ week_number: selected.week_number ?? 1, weekday: selected.weekday ?? 1 }))} closeLabel={t('common:actions.close')} onClose={() => setSelectedKey(null)}>
          <div className="mt-2" data-testid="day-editor">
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
              canDuplicate={canAddDays(drafts, 1)}
              onDuplicate={() => duplicate(selected.key)}
              onRemove={() => remove(selected.key)}
              onClose={() => setSelectedKey(null)}
            />
          </div>
        </Sheet>,
        document.body,
      ) : null}
    </section>
  )
}

/** A sheet's name starts with a capital ("Vecka 1, onsdag") even when the phrase it is made from does not. */
const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function DayEditor({
  draft,
  lengthWeeks,
  error,
  workoutHref,
  linkState,
  onChange,
  onMoveToCell,
  onMoveInCell,
  canDuplicate,
  onDuplicate,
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
  canDuplicate: boolean
  onDuplicate: () => void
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
    <div className="space-y-6">
      <div>
        <p className={`font-display text-[1.2rem] leading-[1.2] ${draft.workout?.deleted ? 'text-faint line-through' : 'text-ink'}`}>{draft.workout ? names.workout(draft.workout) : t('programs:days.rest')}</p>
        {meta.length > 0 ? <p className="mt-1 text-[0.85rem] text-muted">{meta.join(' · ')}</p> : null}
        {workoutHref && draft.workout && !draft.workout.deleted ? (
          <Link to={workoutHref(draft.workout.id)} state={linkState} className="mt-1 inline-flex min-h-[44px] items-center text-[0.9rem] font-medium text-accent underline underline-offset-4">{t('build:days.openWorkout')}</Link>
        ) : null}
      </div>

      <div className="grid gap-5 md:grid-cols-[120px_1fr]">
        <div className="block">
          <label htmlFor={`day-${draft.key}-week`} className="mb-2 block text-[0.95rem] font-medium text-ink">{t('programs:days.week')}</label>
          <NumberInput id={`day-${draft.key}-week`} mode="numeric" maxLength={2} value={weekText} onChange={(e) => setWeekText(e.target.value)} onBlur={(e) => commitWeek(e.target.value)} />
        </div>
        <div className="block">
          <span className="mb-2 block text-[0.95rem] font-medium text-ink">{t('programs:days.weekday')}</span>
          <Pills
            options={WEEKDAY_KEYS}
            value={String(weekday) as (typeof WEEKDAY_KEYS)[number]}
            onChange={(v) => { if (v) onMoveToCell({ week_number: week, weekday: Number(v) }) }}
            label={t('programs:days.weekday')}
            render={(v) => t(`programs:weekdayShort.${v}`)}
          />
        </div>
      </div>

      <DayFields draft={draft} onChange={onChange} error={error} />
      <div className="flex gap-2">
        <button type="button" className={`${QUIET_SMALL} flex-1`} onClick={() => onMoveInCell(-1)}>↑ {t('programs:days.moveUp')}</button>
        <button type="button" className={`${QUIET_SMALL} flex-1`} onClick={() => onMoveInCell(1)}>↓ {t('programs:days.moveDown')}</button>
      </div>
      <div>
        <button type="button" className={`${QUIET_SMALL} w-full`} disabled={!canDuplicate} aria-describedby={canDuplicate ? undefined : `day-${draft.key}-dup-reason`} onClick={onDuplicate}>{t('build:programs.duplicateDay')}</button>
        {canDuplicate ? null : <p id={`day-${draft.key}-dup-reason`} className="mt-1.5 text-[0.85rem] text-muted">{t('build:programs.tooMany', { max: PROGRAM_LIMITS.daysMax })}</p>}
      </div>
      <div className="space-y-2">
        <button type="button" className={PRIMARY} onClick={onClose}>{t('build:rows.done')}</button>
        <button type="button" className={`${QUIET} w-full text-danger`} onClick={onRemove}>{t('programs:days.remove')}</button>
      </div>
    </div>
  )
}
