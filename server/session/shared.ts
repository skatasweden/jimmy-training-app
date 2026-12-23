/**
 * Row shapes + the ONE DTO for sessions (in-app routes now, /api/v1 later). Every engine in this
 * folder answers `toSessionDto()`; the read side decorates it with the athlete's display name and
 * the per-row summary computed from the logs (never stored — DOMAIN §4).
 */
import { loggedSetsByRow } from '../coach/guide.js'
import { buildCoachScript, rowsInOrder, type CoachScript } from '../coach/script.js'
import type { SetTarget } from '../workout/prescription.js'
import type { PostMediaDto, SessionPostDto } from '../social/media.js'
import { readBlockResults, type BlockResult } from './block-result-shape.js'
import { applySwaps, readRowOrder, readSnapshot, type Snapshot } from './snapshot.js'
import type { Outcome, SessionStatus } from './validate.js'

export const SESSION_COLUMNS = 'id, org_id, athlete_user_id, assignment_id, program_day_id, plan_item_id, workout_id, status, prescription_snapshot, started_at, completed_at, athlete_notes, rpe_session, corrects_session_id, is_test, row_order, row_swaps, block_results, deleted_at, created_at, updated_at'
export const LOG_COLUMNS = 'id, session_id, exercise_id, workout_exercise_id, position, set_number, outcome, reps, weight_kg, time_s, distance_m, calories, rpe, rir, adjustment_note, prescribed, logged_at'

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
  is_test?: boolean
  /** The person's own order of the rows during the session (2026-12-17); null = the plan's. */
  row_order?: number[] | null
  /** Exercises swapped during the session (2026-12-17): position → the exercise done instead. */
  row_swaps?: unknown
  /** The score of each formatted block (2026-12-23), by its letter. */
  block_results?: unknown
  deleted_at: string | null
  created_at: string
  updated_at: string
}

/**
 * The session as the person is doing it: the prescription snapshot with the exercises swapped
 * during the session (snapshot.ts applySwaps). Every engine that writes or shows logs reads this.
 */
export function sessionSnapshot(row: Pick<SessionRowRecord, 'prescription_snapshot' | 'row_swaps'>): Snapshot {
  return applySwaps(readSnapshot(row.prescription_snapshot), row.row_swaps)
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
  calories?: number | null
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
  calories: number | null
  rpe: number | null
  rir: number | null
  adjustment_note: string | null
  prescribed: SetTarget | null
  logged_at: string
}

/** One snapshot row's state, computed from its logs: how many sets are logged and what the row amounts to. */
export interface RowProgress {
  position: number
  sets_planned: number
  sets_logged: number
  /** null = nothing logged yet. */
  outcome: Outcome | null
}

/** Per-exercise verdict counts, computed from the logs (see rowOutcome). */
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
  /** A test run: kept, never counted in statistics, abilities or the feed (1.12.0). */
  is_test: boolean
  workout: Snapshot['workout']
  day: Snapshot['day']
  program: Snapshot['program']
  summary: SessionSummary
  athlete: { user_id: string; display_name: string }
  created_at: string
  updated_at: string
}

export interface PreviousSet { reps: number | null; weight_kg: number | null; time_s: number | null; distance_m: number | null; calories: number | null }

/** What the person did last time with one exercise: the sets of the latest completed session that logged it. */
export interface PreviousSets {
  session_id: string
  /** That session's completed_at (ISO 8601). */
  date: string
  sets: PreviousSet[]
  /**
   * The exercise is in more than one row (a warm-up row and the main one): the same sets per row,
   * by today's row position. Absent when it is in one row, or was in another number of rows then.
   */
  by_row?: Record<string, PreviousSet[]>
}

/** The full record: summary + the snapshot rows + every log. */
export interface SessionDto extends SessionSummaryDto {
  /** The prescription snapshot, with any exercise swapped during the session (the plan's one as `swapped_from` on the row). */
  snapshot: Snapshot
  /**
   * The row positions in the order they are performed (2026-12-17): the plan's order, or the one
   * the person chose during the session ("do it later"). The coach script's steps follow it.
   */
  row_order: number[]
  /** The score of each formatted block that has one, by its letter: { "A": { time_s: 754 } } (block-result.ts). */
  block_results: Record<string, BlockResult>
  logs: SetLogDto[]
  /** Per snapshot row: sets planned / logged and the row's outcome so far. */
  progress: RowProgress[]
  /**
   * The coach script of the snapshot (server/coach/script.ts): the ordered steps with their clocks
   * — what the training page plays — with each step's `guide` in the person's own numbers, from
   * the abilities frozen at start (`snapshot.abilities`).
   */
  coach: CoachScript
  /**
   * A session in progress: per exercise id of the snapshot, what the person did the last time they
   * logged it (read.ts readPrevious). Empty for an exercise never logged before, and `{}` for a
   * session that is not in progress.
   */
  previous: Record<string, PreviousSets>
  /** Signed URL (1 h) of the LIVE workout's cover (catalog truth, like exercise media — not snapshotted); null without one. */
  workout_cover_url: string | null
  /**
   * The post beside the session (social 2026-11-26): the description followers see. null until the
   * session is completed — the completion shows it (its id is the session id).
   */
  post: SessionPostDto | null
  /** The images and videos of the session (signed URLs, 1 h), in order; `exercise_id` set = on that exercise. */
  media: PostMediaDto[]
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
    calories: r.calories ?? null,
    rpe: numOrNull(r.rpe),
    rir: r.rir ?? null,
    adjustment_note: r.adjustment_note ?? null,
    prescribed: r.prescribed ?? null,
    logged_at: r.logged_at,
  }
}

/**
 * What a row amounts to, from the outcomes of its logged sets: every set skipped → skipped; every
 * planned set logged exactly as prescribed → done; anything else (a changed value, a skipped set
 * among done ones, fewer or more sets than planned) → adjusted.
 */
export function rowOutcome(setsPlanned: number, outcomes: Outcome[]): Outcome | null {
  if (outcomes.length === 0) return null
  if (outcomes.every((o) => o === 'skipped')) return 'skipped'
  if (outcomes.every((o) => o === 'done') && outcomes.length >= Math.max(setsPlanned, 1)) return 'done'
  return 'adjusted'
}

/** Every snapshot row with its logged-set count and outcome (rows without logs included). */
export function progressOf(snapshot: Snapshot, logs: Array<Pick<SetLogDto, 'position' | 'outcome'>>): RowProgress[] {
  const byPosition = new Map<number, Outcome[]>()
  for (const l of logs) byPosition.set(l.position, [...(byPosition.get(l.position) ?? []), l.outcome])
  return snapshot.rows.map((row) => {
    const planned = Array.isArray(row.prescription?.sets) ? row.prescription.sets.length : 0
    const outcomes = byPosition.get(row.position) ?? []
    return { position: row.position, sets_planned: planned, sets_logged: outcomes.length, outcome: rowOutcome(planned, outcomes) }
  })
}

/** rows_total from the snapshot; the rest from the rows that have at least one logged set. */
export function summarize(snapshot: Snapshot, logs: Array<Pick<SetLogDto, 'position' | 'outcome'>>): SessionSummary {
  let logged = 0, done = 0, adjusted = 0, skipped = 0
  for (const r of progressOf(snapshot, logs)) {
    if (r.outcome === null) continue
    logged++
    if (r.outcome === 'done') done++
    else if (r.outcome === 'adjusted') adjusted++
    else skipped++
  }
  return { rows_total: snapshot.rows.length, rows_logged: logged, done, adjusted, skipped }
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
    is_test: row.is_test === true,
    workout: snapshot.workout,
    day: snapshot.day,
    program: snapshot.program,
    summary: summarize(snapshot, extras.logs),
    athlete: { user_id: row.athlete_user_id, display_name: extras.displayName },
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

/**
 * The coach script of a session: the snapshot rows resolved with the abilities frozen at start;
 * a percent_top_set follows its row's top set as lifted (as planned until it is).
 */
export function sessionCoachScript(snapshot: Snapshot, logs: Array<Pick<SetLogDto, 'position' | 'exercise_id' | 'set_number' | 'outcome' | 'weight_kg'>>, order: readonly number[] | null = null): CoachScript {
  return buildCoachScript(snapshot.rows, snapshot.abilities, loggedSetsByRow(logs), order, snapshot.blocks)
}

export function toSessionDto(row: SessionRowRecord, extras: { displayName: string; logs: SetLogRecord[]; workoutCoverUrl?: string | null; previous?: Record<string, PreviousSets>; post?: SessionPostDto | null; media?: PostMediaDto[] }): SessionDto {
  const logs = [...extras.logs].sort((a, b) => a.position - b.position || a.set_number - b.set_number).map(toLogDto)
  const snapshot = sessionSnapshot(row)
  const order = readRowOrder(row.row_order)
  return {
    ...toSessionSummaryDto(row, { displayName: extras.displayName, logs }),
    snapshot,
    row_order: rowsInOrder(snapshot.rows, order),
    block_results: readBlockResults(row.block_results),
    logs,
    progress: progressOf(snapshot, logs),
    coach: sessionCoachScript(snapshot, logs, order),
    previous: extras.previous ?? {},
    workout_cover_url: extras.workoutCoverUrl ?? null,
    post: extras.post ?? null,
    media: extras.media ?? [],
  }
}
