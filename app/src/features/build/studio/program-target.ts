/**
 * The program studio's pure helpers (spec 2026-12-18 §8): which day opens first, where a day added
 * from the Pass tab lands, and how many days share a workout. No business rule lives here —
 * positions and slots are derived by the server from array order.
 */
import { cellKey, groupByCell, WEEKDAYS, type DayDraft, type DayWorkoutRef } from '@/lib/program-days'
import type { ScheduleMode } from '@/hooks/usePrograms'

export type Cell = { week_number: number; weekday: number }

/** Where "+" in the Pass tab puts a day: after a day (sequence), into a cell (weekly), or onto a day (its workout is replaced). */
export type DayTarget =
  | { kind: 'after'; key: string | null }
  | { kind: 'cell'; cell: Cell }
  | { kind: 'replace'; key: string }

/** The day the studio opens on: the `?day=` id when it still exists, else the first day with a live workout, else the first day. */
export function initialDayKey(drafts: DayDraft[], dayId: string | null): string | null {
  if (dayId) {
    const hit = drafts.find((d) => d.id === dayId)
    if (hit) return hit.key
  }
  return (drafts.find((d) => d.workout && !d.workout.deleted) ?? drafts[0])?.key ?? null
}

/**
 * The cell a new weekly day goes to when no cell was chosen: the next empty weekday after the
 * selected day in its week (wrapping inside that week); a full week → the selected day's own cell.
 * Nothing selected → week 1.
 */
export function nextFreeCell(drafts: DayDraft[], selected: DayDraft | null): Cell {
  const week = selected?.week_number ?? 1
  const from = selected?.weekday ?? 0
  const taken = groupByCell(drafts)
  for (let step = 1; step <= 7; step++) {
    const weekday = ((from + step - 1) % 7) + 1
    if (!taken.has(cellKey(week, weekday))) return { week_number: week, weekday }
  }
  return { week_number: week, weekday: selected?.weekday ?? WEEKDAYS[0] }
}

/** The target when the coach did not pick one: after the selected (or last) day, or the next free cell. */
export function defaultTarget(mode: ScheduleMode, drafts: DayDraft[], selectedKey: string | null): DayTarget {
  const selected = selectedKey ? drafts.find((d) => d.key === selectedKey) ?? null : null
  if (mode === 'weekly') return { kind: 'cell', cell: nextFreeCell(drafts, selected) }
  return { kind: 'after', key: selected?.key ?? drafts[drafts.length - 1]?.key ?? null }
}

/** Puts `day` at the target: right after a day (unknown or null → at the end), or as the last slot of a cell. */
export function addDay(drafts: DayDraft[], target: Exclude<DayTarget, { kind: 'replace' }>, day: DayDraft): DayDraft[] {
  if (target.kind === 'cell') return [...drafts, { ...day, week_number: target.cell.week_number, weekday: target.cell.weekday }]
  const i = target.key ? drafts.findIndex((d) => d.key === target.key) : -1
  if (i < 0) return [...drafts, day]
  return [...drafts.slice(0, i + 1), day, ...drafts.slice(i + 1)]
}

/** The same day pointing at another workout (Byt pass, "Gör en egen kopia"). */
export function replaceWorkout(drafts: DayDraft[], key: string, ref: DayWorkoutRef): DayDraft[] {
  return drafts.map((d) => (d.key === key ? { ...d, workout: ref } : d))
}

/** How many days of the program use this workout (an edit to it changes them all). */
export function sharedCount(drafts: DayDraft[], workoutId: string): number {
  return drafts.reduce((n, d) => (d.workout?.id === workoutId ? n + 1 : n), 0)
}

/**
 * After a week was copied over another (Duplicera veckan, Replace) and the selected day `key` went
 * with it: the copy that took its place — the same weekday and slot of `week`, else the last copy on
 * that weekday, else the week's first day. null when the week has no days.
 */
export function copyInWeek(prev: DayDraft[], next: DayDraft[], key: string, week: number): string | null {
  const old = prev.find((d) => d.key === key)
  const inWeek = next.filter((d) => d.week_number === week)
  if (!old) return inWeek[0]?.key ?? null
  const slot = prev.filter((d) => d.week_number === old.week_number && d.weekday === old.weekday).findIndex((d) => d.key === key)
  const sameDay = inWeek.filter((d) => d.weekday === old.weekday)
  return (sameDay[slot] ?? sameDay[sameDay.length - 1] ?? inWeek[0])?.key ?? null
}
