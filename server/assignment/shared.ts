/**
 * Row shapes + the ONE DTO for assignments (in-app routes now, /api/v1 later). Every engine in
 * this folder answers `toAssignmentDto()`; the read side decorates it with the program summary,
 * the athlete's display name and the computed schedule (server/program-schedule/next.ts).
 */
import type { PlanDto } from '../assignment-plan/next.js'
import type { ScheduleDto } from '../program-schedule/next.js'
import type { ProgramDayDto } from '../program/shared.js'
import type { ScheduleMode } from '../program/validate.js'
import type { AssignmentStatus } from './validate.js'

export const ASSIGNMENT_COLUMNS = 'id, org_id, program_id, athlete_user_id, assigned_by, status, start_date, paused_at, plan_version, notes, ended_at, created_at, updated_at'

export interface AssignmentRowRecord {
  id: string
  org_id: string
  program_id: string
  athlete_user_id: string
  assigned_by: string | null
  status: AssignmentStatus
  start_date: string
  paused_at: string | null
  plan_version: number
  notes: string | null
  ended_at: string | null
  created_at: string
  updated_at: string
}

export interface AssignmentProgramSummary {
  id: string
  name: string
  slug: string
  schedule_mode: ScheduleMode
  length_weeks: number | null
  /** The program was soft-deleted after this assignment ended (open ones block the delete). */
  deleted: boolean
  /** Signed URL (1 h) of the program's cover, read-time minted — null without a cover. */
  cover_url: string | null
}

/** The program that was active until another one was begun or resumed. */
export interface PausedAssignment { id: string; program_id: string; program_name: string }

export interface AssignmentDto {
  id: string
  org_id: string
  program_id: string
  athlete_user_id: string
  assigned_by: string | null
  status: AssignmentStatus
  start_date: string
  /** When the current pause began; null unless status is 'paused'. */
  paused_at: string | null
  /** DERIVED (deprecated, /api/v1 freeze): sequence = done required items; weekly = 0. The column is gone. */
  cursor_sequence_index: number
  plan_version: number
  /** Computed for the caller's `date`; null when the program row is gone. */
  plan: PlanDto | null
  notes: string | null
  ended_at: string | null
  created_at: string
  updated_at: string
  program: AssignmentProgramSummary | null
  athlete: { user_id: string; display_name: string }
  /** DERIVED (deprecated, /api/v1 freeze): the old schedule shape recomputed from the plan. */
  schedule: ScheduleDto | null
  /** Single read only: the program's ordered days (the plan view). */
  days?: ProgramDayDto[]
  /** The answer of create and resume only: what was paused to make this one the active program ([] = nothing). */
  paused_assignments?: PausedAssignment[]
  /** The answer of cancel and complete only: a session of this program that is still in progress (save or discard it), else null. */
  open_session_id?: string | null
}

export function toAssignmentDto(
  row: AssignmentRowRecord,
  extras: { program: AssignmentProgramSummary | null; displayName: string; schedule: ScheduleDto | null; plan: PlanDto | null; derivedCursor: number; days?: ProgramDayDto[] },
): AssignmentDto {
  const dto: AssignmentDto = {
    id: row.id,
    org_id: row.org_id,
    program_id: row.program_id,
    athlete_user_id: row.athlete_user_id,
    assigned_by: row.assigned_by ?? null,
    status: row.status,
    start_date: row.start_date,
    paused_at: row.paused_at ?? null,
    cursor_sequence_index: extras.derivedCursor,
    plan_version: row.plan_version,
    plan: extras.plan,
    notes: row.notes ?? null,
    ended_at: row.ended_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    program: extras.program,
    athlete: { user_id: row.athlete_user_id, display_name: extras.displayName },
    schedule: extras.schedule,
  }
  if (extras.days) dto.days = extras.days
  return dto
}
