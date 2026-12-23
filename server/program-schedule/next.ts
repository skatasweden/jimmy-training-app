/**
 * THE "next workout" engine (docs/DOMAIN-MODEL.md §3.4, §4 "calculated, never stored"). A pure
 * function over a program (ordered days), an assignment (status, start_date, cursor) and the
 * caller's calendar day. Nothing here touches the DB; server/assignment/read.ts loads the rows
 * and calls computeSchedule() once per assignment. The client never computes "today"/"next".
 *
 *   sequence — position = cursor_sequence_index (last completed index, 0 = nothing done);
 *              next = the day with the smallest sequence_index > cursor; none → phase 'ended'.
 *   weekly   — week 1 = the ISO week (Mon–Sun) containing start_date; today's cell = (week,
 *              ISO weekday); phase 'upcoming' before week 1, 'ended' when no planned day exists at
 *              or after today's cell; next = today's first day, else the first later planned cell.
 *
 * Dates are `YYYY-MM-DD` strings handled through Date.UTC — no timezone anywhere; the client
 * passes its local calendar day (?date=), the server defaults to the UTC day.
 */
import type { ProgramDayDto, ProgramDto } from '../program/shared.js'
import type { ScheduleMode } from '../program/validate.js'

export type SchedulePhase = 'upcoming' | 'active' | 'ended'

export interface ScheduleDto {
  mode: ScheduleMode
  phase: SchedulePhase
  /** The day to do next (sequence: cursor + 1; weekly: today's first day, else the next planned cell). */
  next: ProgramDayDto | null
  /** Weekly only: the calendar date of `next`. */
  next_date: string | null
  /** Weekly: every day in today's cell (by slot). Sequence: [next] or []. */
  today: ProgramDayDto[]
  /** sequence: done = days with index ≤ cursor / total days. weekly: current week (clamped 0..length) / length_weeks. */
  progress: { done: number; total: number }
  /** Weekly: today's coordinates (week may be < 1 before the start or > length after the end). */
  week: number | null
  weekday: number | null
  /** Sequence: the raw cursor. */
  cursor: number | null
}

export interface ScheduleAssignmentInput {
  start_date: string
  cursor_sequence_index: number
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const DAY_MS = 86_400_000

/** True for a real calendar date in `YYYY-MM-DD` form (2000-01-01 … 2100-12-31). */
export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const m = ISO_DATE_RE.exec(value)
  if (!m) return false
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false
  const t = Date.UTC(y, mo - 1, d)
  const back = new Date(t)
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d
}

function toUtcMs(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

function fromUtcMs(ms: number): string {
  const dt = new Date(ms)
  const y = dt.getUTCFullYear()
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const d = String(dt.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(iso: string): number {
  const js = new Date(toUtcMs(iso)).getUTCDay() // 0 = Sunday
  return js === 0 ? 7 : js
}

/** The Monday of the ISO week containing `iso`. */
export function mondayOf(iso: string): string {
  return addDays(iso, 1 - isoWeekday(iso))
}

export function addDays(iso: string, days: number): string {
  return fromUtcMs(toUtcMs(iso) + days * DAY_MS)
}

/** Whole days from a to b (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / DAY_MS)
}

/** The UTC calendar day — the server default when the client sends no ?date=. */
export function todayIso(now: Date = new Date()): string {
  return fromUtcMs(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
}

/** Weekly: the calendar date of (week, weekday) for an assignment anchored on start_date. */
export function dateOfCell(startDate: string, week: number, weekday: number): string {
  return addDays(mondayOf(startDate), (week - 1) * 7 + (weekday - 1))
}

/** Weekly: today's (week, weekday) coordinates for an assignment anchored on start_date. */
export function cellOfDate(startDate: string, date: string): { week: number; weekday: number } {
  const diff = daysBetween(mondayOf(startDate), mondayOf(date))
  return { week: Math.floor(diff / 7) + 1, weekday: isoWeekday(date) }
}

/**
 * The day a program starts when nobody chose one (2026-12-23): today. A weekly program whose week 1
 * has a required workout on a weekday that has already passed starts on the coming Monday instead,
 * so nobody is behind from the first second. It can still be begun early.
 */
export function defaultStartDate(
  mode: ScheduleMode,
  days: ReadonlyArray<Pick<ProgramDayDto, 'week_number' | 'weekday' | 'workout_id' | 'is_optional'>>,
  today: string,
): string {
  const weekday = isoWeekday(today)
  const behind = mode === 'weekly' && days.some((d) => d.week_number === 1 && d.workout_id !== null && !d.is_optional && d.weekday !== null && d.weekday < weekday)
  return behind ? addDays(mondayOf(today), 7) : today
}

/**
 * How far a paused weekly plan moves when it is resumed (2026-12-23): the whole weeks between the
 * Monday of the pause and the Monday of today, in days. Nothing within the same week, and a program
 * that had not begun loses nothing before its start date. `firstLeft` = the date of the first
 * required workout that was not late when the pause began: weeks with nothing left to do before it
 * were no part of the pause, so it lands in the week of today.
 */
export function pauseShiftDays(pausedAt: string, startDate: string, today: string, firstLeft: string | null = null): number {
  const from = [todayIso(new Date(pausedAt)), startDate, firstLeft ?? ''].sort().at(-1) as string
  return Math.max(0, daysBetween(mondayOf(from), mondayOf(today)))
}

export function computeSchedule(program: Pick<ProgramDto, 'schedule_mode' | 'length_weeks' | 'days'>, a: ScheduleAssignmentInput, date: string): ScheduleDto {
  return program.schedule_mode === 'sequence' ? sequenceSchedule(program.days, a.cursor_sequence_index) : weeklySchedule(program, a.start_date, date)
}

function sequenceSchedule(days: ProgramDayDto[], cursor: number): ScheduleDto {
  const ordered = days.filter((d) => d.sequence_index !== null).sort((x, y) => (x.sequence_index ?? 0) - (y.sequence_index ?? 0))
  const next = ordered.find((d) => (d.sequence_index ?? 0) > cursor) ?? null
  const done = ordered.filter((d) => (d.sequence_index ?? 0) <= cursor).length
  return {
    mode: 'sequence',
    phase: next ? 'active' : 'ended',
    next,
    next_date: null,
    today: next ? [next] : [],
    progress: { done, total: ordered.length },
    week: null,
    weekday: null,
    cursor,
  }
}

function weeklySchedule(program: Pick<ProgramDto, 'length_weeks' | 'days'>, startDate: string, date: string): ScheduleDto {
  const length = program.length_weeks ?? 0
  const { week, weekday } = cellOfDate(startDate, date)
  const planned = program.days
    .filter((d) => d.week_number !== null && d.weekday !== null)
    .sort((x, y) => (x.week_number ?? 0) - (y.week_number ?? 0) || (x.weekday ?? 0) - (y.weekday ?? 0) || x.slot - y.slot)
  const cellKey = (w: number, wd: number) => w * 10 + wd
  const todayKey = cellKey(week, weekday)
  const today = week >= 1 && week <= length ? planned.filter((d) => cellKey(d.week_number ?? 0, d.weekday ?? 0) === todayKey) : []
  // Days at or after today's cell, in calendar order — the first one is `next`.
  const upcoming = planned.filter((d) => cellKey(d.week_number ?? 0, d.weekday ?? 0) >= todayKey && (d.week_number ?? 0) <= length)
  const next = upcoming[0] ?? null
  const phase: SchedulePhase = week < 1 ? 'upcoming' : next ? 'active' : 'ended'
  return {
    mode: 'weekly',
    phase,
    next,
    next_date: next ? dateOfCell(startDate, next.week_number ?? 1, next.weekday ?? 1) : null,
    today,
    progress: { done: Math.min(Math.max(week, 0), length), total: length },
    week,
    weekday,
    cursor: null,
  }
}
