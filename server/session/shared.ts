/**
 * Row shapes + the ONE DTO for sessions (in-app routes now, /api/v1 later). Every engine in this
 * folder answers `toSessionDto()`; the read side decorates it with the athlete's display name and
 * the per-row summary computed from the logs (never stored — DOMAIN §4).
 */
import type { SetTarget } from '../workout/prescription.js'
import { readSnapshot, type Snapshot } from './snapshot.js'
import type { Outcome, SessionStatus } from './validate.js'

export const SESSION_COLUMNS = 'id, org_id, athlete_user_id, assignment_id, program_day_id, plan_item_id, workout_id, status, prescription_snapshot, started_at, completed_at, athlete_notes, rpe_session, corrects_session_id, deleted_at, created_at, updated_at'
export const LOG_COLUMNS = 'id, session_id, exercise_id, workout_exercise_id, position, set_number, outcome, reps, weight_kg, time_s, distance_m, rpe, rir, adjustment_note, prescribed, logged_at'

export interface SessionRowRecord {
  id: string
  org_id: string
  athlete_user_id: string
  assignment_id: string | null
  program_day_id: string | null
  plan_item_id: string | null
  workout_id: string | null
  status: SessionStatus
  prescription_snapshot: unknown
  started_at: string
  completed_at: string | null
  athlete_notes: string | null
  rpe_session: number | string | null
  corrects_session_id: string | null
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export interface SetLogRecord {
  id: string
  session_id: string
  exercise_id: string
  workout_exercise_id: string | null
  position: number
  set_number: number
  outcome: Outcome
  reps: number | null
  weight_kg: number | string | null
  time_s: number | null
  distance_m: number | null
  rpe: number | string | null
  rir: number | null
  adjustment_note: string | null
  prescribed: SetTarget | null
  logged_at: string
}

export interface SetLogDto {
  id: string
  exercise_id: string
  workout_exercise_id: string | null
  position: number
  set_number: number
  outcome: Outcome
  reps: number | null
  weight_kg: number | null
  time_s: number | null
  distance_m: number | null
  rpe: number | null
  rir: number | null
  adjustment_note: string | null
  prescribed: SetTarget | null
  logged_at: string
}

/** Per-exercise verdict counts, computed from the logs (all sets of a row share the outcome). */
export interface SessionSummary {
  rows_total: number
  rows_logged: number
  done: number
  adjusted: number
  skipped: number
}

/** The list shape: no snapshot rows, no logs — what history and the coach page render. */
export interface SessionSummaryDto {
  id: string
  org_id: string
  athlete_user_id: string
  assignment_id: string | null
  program_day_id: string | null
  plan_item_id: string | null
  workout_id: string | null
  status: SessionStatus
  started_at: string
  completed_at: string | null
  athlete_notes: string | null
  rpe_session: number | null
  corrects_session_id: string | null
  workout: Snapshot['workout']
  day: Snapshot['day']
  program: Snapshot['program']
  summary: SessionSummary
  athlete: { user_id: string; display_name: string }
  created_at: string
  updated_at: string
}

/** The full record: summary + the snapshot rows + every log. */
export interface SessionDto extends SessionSummaryDto {
  snapshot: Snapshot
  logs: SetLogDto[]
  /** Signed URL (1 h) of the LIVE workout's cover (catalog truth, like exercise media — not snapshotted); null without one. */
  workout_cover_url: string | null
}

function numOrNull(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined) return null
  const n = typeof v === 'string' ? Number(v) : v
  return Number.isFinite(n) ? n : null
}

export function toLogDto(r: SetLogRecord): SetLogDto {
  return {
    id: r.id,
    exercise_id: r.exercise_id,
    workout_exercise_id: r.workout_exercise_id ?? null,
    position: r.position,
    set_number: r.set_number,
    outcome: r.outcome,
    reps: r.reps ?? null,
    weight_kg: numOrNull(r.weight_kg),
    time_s: r.time_s ?? null,
    distance_m: r.distance_m ?? null,
    rpe: numOrNull(r.rpe),
    rir: r.rir ?? null,
    adjustment_note: r.adjustment_note ?? null,
    prescribed: r.prescribed ?? null,
    logged_at: r.logged_at,
  }
}

/** rows_total from the snapshot; the rest from distinct positions in the logs. */
export function summarize(snapshot: Snapshot, logs: Array<Pick<SetLogDto, 'position' | 'outcome'>>): SessionSummary {
  const byPosition = new Map<number, Outcome>()
  for (const l of logs) if (!byPosition.has(l.position)) byPosition.set(l.position, l.outcome)
  let done = 0, adjusted = 0, skipped = 0
  for (const o of byPosition.values()) {
    if (o === 'done') done++
    else if (o === 'adjusted') adjusted++
    else skipped++
  }
  return { rows_total: snapshot.rows.length, rows_logged: byPosition.size, done, adjusted, skipped }
}

export function toSessionSummaryDto(row: SessionRowRecord, extras: { displayName: string; logs: Array<Pick<SetLogDto, 'position' | 'outcome'>> }): SessionSummaryDto {
  const snapshot = readSnapshot(row.prescription_snapshot)
  return {
    id: row.id,
    org_id: row.org_id,
    athlete_user_id: row.athlete_user_id,
    assignment_id: row.assignment_id ?? null,
    program_day_id: row.program_day_id ?? null,
    plan_item_id: row.plan_item_id ?? null,
    workout_id: row.workout_id ?? null,
    status: row.status,
    started_at: row.started_at,
    completed_at: row.completed_at ?? null,
    athlete_notes: row.athlete_notes ?? null,
    rpe_session: numOrNull(row.rpe_session),
    corrects_session_id: row.corrects_session_id ?? null,
    workout: snapshot.workout,
    day: snapshot.day,
    program: snapshot.program,
    summary: summarize(snapshot, extras.logs),
    athlete: { user_id: row.athlete_user_id, display_name: extras.displayName },
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function toSessionDto(row: SessionRowRecord, extras: { displayName: string; logs: SetLogRecord[]; workoutCoverUrl?: string | null }): SessionDto {
  const logs = [...extras.logs].sort((a, b) => a.position - b.position || a.set_number - b.set_number).map(toLogDto)
  return { ...toSessionSummaryDto(row, { displayName: extras.displayName, logs }), snapshot: readSnapshot(row.prescription_snapshot), logs, workout_cover_url: extras.workoutCoverUrl ?? null }
}
