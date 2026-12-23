/**
 * Row shapes + the ONE DTO for plan items (spec §2.1, §4.5). Every engine in this folder answers
 * these; the read side signs workout covers once per request (signCovers) exactly like programs.
 */
import type { MediaObject } from '../media/engine.js'
import { coverUrlOf } from '../workout/shared.js'

export type PlanItemStatus = 'planned' | 'done' | 'skipped'
export type PlanItemSource = 'program' | 'athlete' | 'coach'

export const PLAN_ITEM_SELECT =
  'id, org_id, assignment_id, program_day_id, workout_id, position, scheduled_date, scheduled_date_overridden, is_optional, label, notes, status, skip_note, session_id, source, status_changed_at, created_at, updated_at, workout:workouts(id, name, est_duration_min, deleted_at, cover, rows:workout_exercises(count)), session:workout_sessions!assignment_plan_items_session_id_fkey(deleted_at)'

export interface PlanItemWorkoutEmbed {
  id: string
  name: string
  est_duration_min: number | null
  deleted_at: string | null
  cover?: MediaObject | null
  rows?: Array<{ count: number }> | null
}

export interface PlanItemRowRecord {
  id: string
  org_id: string
  assignment_id: string
  program_day_id: string | null
  workout_id: string | null
  position: number
  scheduled_date: string | null
  scheduled_date_overridden: boolean
  is_optional: boolean
  label: string | null
  notes: string | null
  status: PlanItemStatus
  skip_note: string | null
  session_id: string | null
  source: PlanItemSource
  status_changed_at: string | null
  created_at: string
  updated_at: string
  /** PostgREST embeds a single object for a to-one FK (may come back as an array). */
  workout: PlanItemWorkoutEmbed | PlanItemWorkoutEmbed[] | null
  session: { deleted_at: string | null } | null
}

export interface PlanItemDto {
  id: string
  position: number
  status: PlanItemStatus
  source: PlanItemSource
  program_day_id: string | null
  workout: { id: string; name: string; est_duration_min: number | null; exercise_count: number; deleted: boolean; cover_url: string | null } | null
  label: string | null
  notes: string | null
  is_optional: boolean
  scheduled_date: string | null
  scheduled_date_overridden: boolean
  skip_note: string | null
  /** The session that finished it; null once that session is deleted (restoring it brings the link back). */
  session_id: string | null
  status_changed_at: string | null
}

const NO_URLS: ReadonlyMap<string, string> = new Map()

function one<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null
  return v ?? null
}

export function toPlanItemDto(row: PlanItemRowRecord, urls: ReadonlyMap<string, string> = NO_URLS): PlanItemDto {
  const w = one(row.workout)
  return {
    id: row.id,
    position: row.position,
    status: row.status,
    source: row.source,
    program_day_id: row.program_day_id ?? null,
    workout: w
      ? { id: w.id, name: w.name, est_duration_min: w.est_duration_min ?? null, exercise_count: w.rows?.[0]?.count ?? 0, deleted: !!w.deleted_at, cover_url: coverUrlOf(w.cover, urls) }
      : null,
    label: row.label ?? null,
    notes: row.notes ?? null,
    is_optional: !!row.is_optional,
    scheduled_date: row.scheduled_date ?? null,
    scheduled_date_overridden: !!row.scheduled_date_overridden,
    skip_note: row.skip_note ?? null,
    session_id: row.session?.deleted_at ? null : (row.session_id ?? null),
    status_changed_at: row.status_changed_at ?? null,
  }
}

/** Every cover a plan read references — input for signCovers, ONE call per request. */
export function planItemCovers(rows: PlanItemRowRecord[]): Array<MediaObject | null | undefined> {
  return rows.map((r) => one(r.workout)?.cover)
}
