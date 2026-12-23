/**
 * THE "what is next" decider over the athlete's queue (spec §3 next.ts). Pure — no DB. Replaces
 * the cursor branch of server/program-schedule/next.ts for the app; the old computeSchedule()
 * stays only as the derived, deprecated /api/v1 shape (server/assignment/read.ts).
 *
 *   sequence — next = first planned non-optional item by position.
 *   weekly   — next = first planned non-optional item with scheduled_date ≤ date, else the
 *              earliest future one; phase 'upcoming' before the first date. A past, unplayed
 *              workout is simply still next (no auto-skip — the product is non-nagging); a rest day
 *              from an earlier date is passed over, and is next only when nothing else is left. It
 *              stays in `upcoming`: a reorder needs every planned id.
 *   optional_now — the optional (bonus) items to offer right now: weekly → the planned optional
 *              items dated inside the ISO week (Monday–Sunday) of `date`, plus any undated ones;
 *              sequence → every planned optional item. `optional` keeps the whole list.
 *   ended    — no planned required item exists (auto-complete makes this transient for active
 *              assignments; total_required === 0 is the client's "noPlan" empty state).
 */
import type { ScheduleMode } from '../program/validate.js'
import { addDays, mondayOf } from '../program-schedule/next.js'
import type { PlanItemDto } from './shared.js'

export type PlanPhase = 'upcoming' | 'active' | 'ended'

export interface PlanDto {
  mode: ScheduleMode
  phase: PlanPhase
  plan_version: number
  /** Never optional, never done/skipped. */
  next: PlanItemDto | null
  /** weekly: planned items dated exactly `date`. sequence: [next] or []. */
  today: PlanItemDto[]
  /** planned, non-optional, in position/date order, minus next. */
  upcoming: PlanItemDto[]
  /** is_optional && planned — the whole plan's bonus items. */
  optional: PlanItemDto[]
  /** The bonus items to offer now — weekly: those dated in `date`'s ISO week (or undated); sequence: = optional. */
  optional_now: PlanItemDto[]
  /** done + skipped, newest status_changed_at first. */
  finished: PlanItemDto[]
  done_count: number
  skipped_count: number
  total_required: number
  /** weekly: next's calendar date. */
  next_date: string | null
}

export function computePlan(mode: ScheduleMode, planVersion: number, items: PlanItemDto[], date: string): PlanDto {
  const byPos = [...items].sort((a, b) => a.position - b.position)
  const planned = byPos.filter((i) => i.status === 'planned')
  const optional = planned.filter((i) => i.is_optional)
  const finished = byPos
    .filter((i) => i.status !== 'planned')
    .sort((a, b) => (b.status_changed_at ?? '').localeCompare(a.status_changed_at ?? ''))
  const total_required = byPos.filter((i) => !i.is_optional).length
  const done_count = byPos.filter((i) => i.status === 'done' && !i.is_optional).length
  const skipped_count = byPos.filter((i) => i.status === 'skipped' && !i.is_optional).length
  const base = { mode, plan_version: planVersion, optional, finished, done_count, skipped_count, total_required }

  if (mode === 'sequence') {
    const required = planned.filter((i) => !i.is_optional)
    const next = required[0] ?? null
    return {
      ...base,
      optional_now: optional,
      phase: next ? 'active' : 'ended',
      next,
      today: next ? [next] : [],
      upcoming: required.slice(1),
      next_date: null,
    }
  }

  const required = planned
    .filter((i) => !i.is_optional)
    .sort((a, b) => (a.scheduled_date ?? '').localeCompare(b.scheduled_date ?? '') || a.position - b.position)
  const due = required.filter((i) => (i.scheduled_date ?? '') <= date)
  const next = due.find((i) => i.workout !== null || i.scheduled_date === date) ?? required.find((i) => (i.scheduled_date ?? '') > date) ?? required[0] ?? null
  const phase: PlanPhase = !next ? 'ended' : due.length === 0 ? 'upcoming' : 'active'
  const weekStart = mondayOf(date)
  const weekEnd = addDays(weekStart, 6)
  return {
    ...base,
    optional_now: optional.filter((i) => !i.scheduled_date || (i.scheduled_date >= weekStart && i.scheduled_date <= weekEnd)),
    phase,
    next,
    today: planned.filter((i) => i.scheduled_date === date),
    upcoming: required.filter((i) => i !== next),
    next_date: next?.scheduled_date ?? null,
  }
}
