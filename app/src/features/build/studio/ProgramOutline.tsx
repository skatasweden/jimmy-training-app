import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { PROGRAM_LIMITS } from '@/hooks/usePrograms'
import { useWorkouts, type WorkoutSummary } from '@/hooks/useWorkouts'
import { useContentName } from '@/hooks/useContentName'
import { canAddDays, cellKey, duplicateDay, groupByCell, maxPlannedWeek, newRestDraft, WEEKDAYS, type DayDraft } from '@/lib/program-days'
import { SortableRows } from '@/components/ui/SortableRows'
import { FACT } from '@/components/soft/soft'
import { PlusIcon } from '@/features/train/session/icons'
import { MoreIcon } from '../ui'
import type { ProgramEditor } from '../programs/useProgramEditor'
import { CopyIcon } from '../programs/DuplicateWeekSheet'
import { addDay, type Cell, type DayTarget } from './program-target'
import { PANE_SCROLL, PaneToggle } from './StudioFrame'

export type ProgramView = 'days' | 'about' | 'share'

const TAB = (on: boolean) => `min-h-[40px] flex-1 whitespace-nowrap rounded-full px-2 text-[0.85rem] font-medium transition-colors duration-150 ${on ? 'bg-ink text-paper' : 'text-ink hover:bg-paper-2'}`
/** A 32px round quiet icon button inside an outline row (pointer-first, inside a 40px row). */
const ICON = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors duration-150 hover:bg-paper-3 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40'
const FOOT = 'inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[0.88rem] font-semibold transition-colors duration-150 disabled:opacity-40'
const LINK = 'block w-full rounded-control px-3 py-2 text-left text-[0.88rem] text-ink hover:bg-paper-3'

/**
 * The program studio's left pane (spec 2026-12-18 §8.1): the program's facts, its three views
 * (Dagar · Om programmet · Dela), and the plan itself — ordered days (sequence, THE
 * `SortableRows`), or weeks → weekdays → days (weekly, one accordion card per week). Selecting a
 * day opens it in the middle; "+" makes a place the target and switches the right pane to Pass;
 * Duplicera dagen / veckan go through the editor's ONE days engine as structural changes.
 */
export function ProgramOutline({
  editor,
  view,
  onView,
  selectedKey,
  onSelect,
  target,
  onTarget,
  openWeeks,
  onToggleWeek,
  onDuplicateWeek,
}: {
  editor: ProgramEditor
  view: ProgramView
  onView: (v: ProgramView) => void
  selectedKey: string | null
  onSelect: (key: string) => void
  /** The explicit place "+" in the Pass tab adds to (highlighted here), or null. */
  target: DayTarget | null
  /** Make a place the target and open the Pass tab. */
  onTarget: (t: DayTarget) => void
  openWeeks: ReadonlySet<number>
  onToggleWeek: (week: number) => void
  onDuplicateWeek: (week: number) => void
}) {
  const { t } = useTranslation(['build', 'programs'])
  const { orgId } = useActiveOrg()
  const library = useWorkouts(orgId)
  const { drafts, values, program } = editor
  const weekly = values.schedule_mode === 'weekly'
  const byId = new Map((library.data ?? []).map((w) => [w.id, w]))

  const facts: string[] = weekly
    ? [t('programs:list.weeks', { count: editor.lengthWeeks }), t('build:studio.program.sessions', { count: drafts.filter((d) => d.workout).length })]
    : [t('programs:mode.sequence'), t('programs:list.days', { count: drafts.length })]

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="program-outline">
      <div className="shrink-0 space-y-2 border-b border-line-soft px-3 pb-2 pt-2">
        <div className="flex items-center gap-1">
          <div className="flex min-w-0 flex-1 flex-wrap gap-1.5 tabular-nums" data-testid="program-facts">
            {facts.map((f) => <span key={f} className={FACT}>{f}</span>)}
            {program.visibility === 'public' ? <span className={FACT}>{t('programs:list.publicBadge')}</span> : null}
          </div>
          <PaneToggle side="left" />
        </div>
        <div role="tablist" aria-label={t('build:studio.program.views')} className="flex gap-1">
          {(['days', 'about', 'share'] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => onView(v)} className={TAB(view === v)}>{t(`build:studio.program.${v}`)}</button>
          ))}
        </div>
      </div>

      {weekly ? (
        <WeeklyOutline editor={editor} byId={byId} selectedKey={selectedKey} onSelect={onSelect} target={target} onTarget={onTarget} openWeeks={openWeeks} onToggleWeek={onToggleWeek} onDuplicateWeek={onDuplicateWeek} />
      ) : (
        <SequenceOutline editor={editor} byId={byId} selectedKey={selectedKey} onSelect={onSelect} target={target} onTarget={onTarget} />
      )}
    </div>
  )
}

type Live = Map<string, WorkoutSummary>

/** "6 övningar · 45 min" from the live workout list (a day's own ref is as old as the last days save). */
function useDayMeta(byId: Live) {
  const { t } = useTranslation('programs')
  return (d: DayDraft): string => {
    if (!d.workout) return t('programs:days.rest')
    const live = byId.get(d.workout.id)
    const count = live?.exercise_count ?? d.workout.exercise_count
    const min = live?.est_duration_min ?? d.workout.est_duration_min
    return [t('programs:days.exercises', { count }), ...(min ? [t('programs:days.minutes', { n: min })] : [])].join(' · ')
  }
}

function SequenceOutline({ editor, byId, selectedKey, onSelect, target, onTarget }: {
  editor: ProgramEditor
  byId: Live
  selectedKey: string | null
  onSelect: (key: string) => void
  target: DayTarget | null
  onTarget: (t: DayTarget) => void
}) {
  const { t } = useTranslation(['build', 'programs'])
  const names = useContentName()
  const meta = useDayMeta(byId)
  const [menuKey, setMenuKey] = useState<string | null>(null)
  const { drafts, onDrafts, dayErrors } = editor
  const room = canAddDays(drafts, 1)
  const titleOf = (d: DayDraft) => (d.label.trim() ? d.label.trim() : d.workout ? names.workout(d.workout) : t('programs:days.rest'))
  const anchor = selectedKey && drafts.some((d) => d.key === selectedKey) ? selectedKey : drafts[drafts.length - 1]?.key ?? null

  function duplicate(key: string) {
    const i = drafts.findIndex((d) => d.key === key)
    if (i < 0 || !room) return
    const next = duplicateDay(drafts, key)
    onDrafts(next, { structural: true })
    onSelect(next[i + 1]!.key)
  }
  function addRest(after: string | null) {
    if (!room) return
    const d = newRestDraft(t('programs:days.rest'))
    onDrafts(addDay(drafts, { kind: 'after', key: after }, d), { structural: true })
    setMenuKey(null)
    onSelect(d.key)
  }
  function remove(key: string) {
    const i = drafts.findIndex((d) => d.key === key)
    const next = drafts.filter((d) => d.key !== key)
    onDrafts(next, { structural: true })
    setMenuKey(null)
    if (selectedKey === key) {
      const near = next[Math.min(i, next.length - 1)]
      if (near) onSelect(near.key)
    }
  }

  return (
    <>
      <div className={`${PANE_SCROLL} px-3 pb-6 pt-3`}>
        {drafts.length === 0 ? (
          <p className="px-2 text-[0.9rem] leading-[1.5] text-muted">{t('build:studio.program.emptyProgram')}</p>
        ) : (
          <SortableRows
            tone="soft"
            ids={drafts.map((d) => d.key)}
            onReorder={(keys) => onDrafts(keys.map((k) => drafts.find((d) => d.key === k)!), { structural: true })}
            labels={{ drag: t('programs:days.drag'), moveUp: t('programs:days.moveUp'), moveDown: t('programs:days.moveDown') }}
            testId="outline-days"
            rowTestId={(i) => `outline-day-${i}`}
            renderItem={(key, i) => {
              const d = drafts.find((x) => x.key === key)
              if (!d) return null
              const on = d.key === selectedKey
              const title = titleOf(d)
              const menu = menuKey === d.key
              const isTarget = target?.kind === 'after' && target.key === d.key
              return (
                <div className="py-1">
                  <div className={`group flex min-h-[56px] items-center gap-1 rounded-control pl-2 pr-1 transition-colors duration-150 ${on ? 'bg-paper-2' : 'hover:bg-paper-2/60'}`}>
                    <button type="button" onClick={() => onSelect(d.key)} aria-current={on || undefined} className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left" data-testid={`outline-day-title-${i}`} title={title}>
                      {d.workout ? null : <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-rest text-[0.66rem] font-semibold uppercase tracking-[0.04em] text-rest-ink">{t('programs:days.restBadge')}</span>}
                      <span className="min-w-0 flex-1">
                        <span className="block text-[0.72rem] tabular-nums text-faint">{t('programs:days.dayN', { n: i + 1 })}</span>
                        <span className={`block truncate font-display text-[0.98rem] leading-[1.2] ${d.workout?.deleted ? 'text-faint line-through' : dayErrors[d.key] ? 'text-danger' : 'text-ink'}`}>{title}</span>
                        {d.workout ? <span className="block truncate text-[0.76rem] text-muted">{meta(d)}{d.is_optional ? ` · ${t('programs:days.optionalBadge')}` : ''}</span> : null}
                      </span>
                    </button>
                    <span className={`shrink-0 items-center ${on || menu ? 'flex' : 'hidden group-hover:flex group-focus-within:flex'}`}>
                      <button type="button" className={ICON} disabled={!room} onClick={() => duplicate(d.key)} aria-label={`${t('build:programs.duplicateDay')} · ${title}`} title={room ? t('build:programs.duplicateDay') : t('build:programs.tooMany', { max: PROGRAM_LIMITS.daysMax })}><CopyIcon size={16} /></button>
                      <button type="button" className={ICON} aria-expanded={menu} onClick={() => setMenuKey(menu ? null : d.key)} aria-label={t('build:studio.program.dayActions', { name: title })} title={t('build:studio.program.dayActions', { name: title })}><MoreIcon /></button>
                    </span>
                  </div>
                  {isTarget ? <div className="mx-2 mt-1 h-[2px] rounded-full bg-accent" aria-hidden="true" data-testid="outline-insert-line" /> : null}
                  {menu ? (
                    <div className="mt-1 rounded-control bg-paper-2 p-1" data-testid="outline-day-menu">
                      <button type="button" className={LINK} disabled={!room} onClick={() => addRest(d.key)}>{t('build:studio.program.addRestAfter')}</button>
                      <button type="button" className={`${LINK} text-danger`} onClick={() => remove(d.key)}>{t('programs:days.remove')}</button>
                    </div>
                  ) : null}
                </div>
              )
            }}
          />
        )}
      </div>
      <Footer>
        <button type="button" className={`${FOOT} bg-accent-tint text-accent hover:bg-accent-tint/70`} disabled={!room} onClick={() => onTarget({ kind: 'after', key: anchor })} title={t('build:studio.program.addDayHint')} data-testid="outline-add-day"><PlusIcon size={15} />{t('build:studio.program.addDay')}</button>
        <button type="button" className={`${FOOT} bg-paper-2 text-ink hover:bg-paper-3`} disabled={!room} onClick={() => addRest(anchor)} data-testid="outline-add-rest"><PlusIcon size={15} />{t('build:studio.program.addRest')}</button>
      </Footer>
    </>
  )
}

function WeeklyOutline({ editor, byId, selectedKey, onSelect, target, onTarget, openWeeks, onToggleWeek, onDuplicateWeek }: {
  editor: ProgramEditor
  byId: Live
  selectedKey: string | null
  onSelect: (key: string) => void
  target: DayTarget | null
  onTarget: (t: DayTarget) => void
  openWeeks: ReadonlySet<number>
  onToggleWeek: (week: number) => void
  onDuplicateWeek: (week: number) => void
}) {
  const { t } = useTranslation(['build', 'programs'])
  const names = useContentName()
  const meta = useDayMeta(byId)
  const { drafts, lengthWeeks, dayErrors } = editor
  const byCell = groupByCell(drafts)
  const weeks = Array.from({ length: Math.max(1, lengthWeeks) }, (_, i) => i + 1)
  const lastWeekEmpty = maxPlannedWeek(drafts) < lengthWeeks
  const room = canAddDays(drafts, 1)
  const titleOf = (d: DayDraft) => (d.label.trim() ? d.label.trim() : d.workout ? names.workout(d.workout) : t('programs:days.rest'))
  const cellName = (c: Cell) => t('programs:week.cell', { week: c.week_number, weekday: t(`programs:weekday.${c.weekday}`) })
  const targetCell = target?.kind === 'cell' ? cellKey(target.cell.week_number, target.cell.weekday) : null
  const step = 'flex h-10 w-10 items-center justify-center rounded-full bg-paper-2 text-[1rem] font-medium text-ink transition-colors duration-150 hover:bg-paper-3 disabled:opacity-40'

  return (
    <>
      <div className={`${PANE_SCROLL} space-y-2 px-3 pb-6 pt-3`}>
        {weeks.map((week) => {
          const inWeek = drafts.filter((d) => d.week_number === week)
          const open = openWeeks.has(week)
          const label = t('build:studio.program.weekToggle', { n: week, count: inWeek.filter((d) => d.workout).length })
          return (
            <section key={week} className="overflow-hidden rounded-card bg-surface shadow-card" data-testid={`outline-week-${week}`}>
              <div className="flex items-center gap-1 pr-1.5">
                <button type="button" onClick={() => onToggleWeek(week)} aria-expanded={open} className="flex min-h-[48px] min-w-0 flex-1 items-center gap-2 pl-3.5 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-[1rem] leading-[1.2] text-ink">{t('programs:week.title', { n: week })}</span>
                    <span className="block text-[0.76rem] tabular-nums text-muted">{t('build:studio.program.sessions', { count: inWeek.filter((d) => d.workout).length })}</span>
                  </span>
                  <span className="sr-only">{label}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 text-faint transition-transform duration-200 ${open ? 'rotate-180' : ''}`}><path d="m6 9 6 6 6-6" /></svg>
                </button>
                <button
                  type="button"
                  className={ICON}
                  onClick={() => onDuplicateWeek(week)}
                  disabled={inWeek.length === 0}
                  aria-haspopup="dialog"
                  aria-label={t('build:programs.duplicateWeekTitle', { n: week })}
                  title={inWeek.length ? t('build:programs.duplicateWeekTitle', { n: week }) : t('build:programs.emptyWeek')}
                  data-testid={`outline-dup-week-${week}`}
                >
                  <CopyIcon size={16} />
                </button>
              </div>
              {open ? (
                <ol className="m-0 list-none border-t border-line-soft p-0 py-1">
                  {WEEKDAYS.map((wd) => {
                    const cell: Cell = { week_number: week, weekday: wd }
                    const items = byCell.get(cellKey(week, wd)) ?? []
                    const isTarget = targetCell === cellKey(week, wd)
                    return (
                      <li key={wd} className={`flex min-h-[36px] items-start gap-1.5 px-2 py-[3px] ${isTarget ? 'bg-accent-tint/60' : ''}`} data-testid={`outline-cell-${week}-${wd}`}>
                        <span className="w-8 shrink-0 pl-1 pt-[7px] text-[0.78rem] font-medium text-muted">{t(`programs:weekdayShort.${wd}`)}</span>
                        <span className="min-w-0 flex-1 space-y-1">
                          {items.map((d) => {
                            const on = d.key === selectedKey
                            const title = titleOf(d)
                            const tone = on ? 'bg-ink text-paper' : dayErrors[d.key] ? 'bg-danger/10 text-danger' : d.workout ? 'bg-accent-tint text-accent hover:bg-accent-tint/70' : 'bg-rest text-rest-ink'
                            return (
                              <button key={d.key} type="button" onClick={() => onSelect(d.key)} aria-current={on || undefined} title={`${title} · ${meta(d)}`} className={`block min-h-[30px] w-full truncate rounded-control px-2 py-[5px] text-left text-[0.84rem] font-medium leading-[1.25] transition-colors duration-150 ${tone} ${d.workout?.deleted ? 'line-through' : ''}`}>
                                {title}{d.is_optional ? <span className="font-normal opacity-75"> · {t('programs:days.optionalBadge')}</span> : null}
                              </button>
                            )
                          })}
                        </span>
                        <button
                          type="button"
                          onClick={() => onTarget({ kind: 'cell', cell })}
                          disabled={!room}
                          aria-label={t('programs:days.addToCell', { cell: cellName(cell) })}
                          title={t('programs:days.addToCell', { cell: cellName(cell) })}
                          className={`flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border-2 border-dashed transition-colors duration-150 disabled:opacity-40 ${isTarget ? 'border-accent text-accent' : 'border-line text-faint hover:border-ink hover:text-ink'}`}
                          data-testid={`outline-add-${week}-${wd}`}
                        >
                          <PlusIcon size={13} />
                        </button>
                      </li>
                    )
                  })}
                </ol>
              ) : null}
            </section>
          )
        })}
      </div>
      <Footer>
        <button type="button" className={step} onClick={() => editor.onLengthWeeks(lengthWeeks - 1)} disabled={lengthWeeks <= PROGRAM_LIMITS.lengthWeeksMin || !lastWeekEmpty} title={lastWeekEmpty ? t('programs:week.removeLast') : t('programs:week.removeLastHint')} aria-label={t('programs:week.removeLast')}>−</button>
        <span className="min-w-[5rem] flex-1 text-center text-[0.9rem] font-medium tabular-nums text-ink" data-testid="outline-weeks">{t('build:days.weeks', { count: lengthWeeks })}</span>
        <button type="button" className={step} onClick={() => editor.onLengthWeeks(lengthWeeks + 1)} disabled={lengthWeeks >= PROGRAM_LIMITS.lengthWeeksMax} aria-label={t('programs:week.add')} title={t('programs:week.add')}>+</button>
      </Footer>
    </>
  )
}

/** The pane's foot: outside the scroller, so adding is always one click away. */
function Footer({ children }: { children: ReactNode }) {
  return <div className="flex shrink-0 items-center gap-2 border-t border-line-soft px-3 py-2.5">{children}</div>
}
