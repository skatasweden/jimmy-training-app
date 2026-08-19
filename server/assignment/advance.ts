/**
 * THE cursor engine (D10) — the only DECIDER of `cursor_sequence_index` moves. Two writers apply
 * its plan: `advanceAssignmentCursor()` here (POST …/advance — the athlete's "Markera som klar" /
 * rest-marker "Klar") and the RPC `session_complete` (slice 7: a completed session on the current
 * next day moves the cursor in the SAME transaction). Both apply the plan with the same guard
 * (`status = 'active' AND cursor = expected`) — optimistic concurrency.
 *
 *   sequence programs only            → 400 not_sequence
 *   assignment must be active         → 409 not_active
 *   programDayId must be the CURRENT next day (computeSchedule) → 409 cursor_moved
 *   the UPDATE is guarded by the old cursor (optimistic concurrency) → 409 cursor_moved
 *   no later day exists               → completed + ended_at in the SAME update
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { computeSchedule, todayIso } from '../program-schedule/next.js'
import { readProgramsWithDays } from '../program/read.js'
import type { ProgramDto } from '../program/shared.js'
import { readAssignment, readAssignmentRow } from './read.js'
import { ASSIGNMENT_COLUMNS, type AssignmentDto, type AssignmentRowRecord } from './shared.js'
import { isUuid } from './validate.js'

export type AdvanceResult =
  | { ok: true; assignment: AssignmentDto }
  | { ok: false; status: 400 | 404 | 409 | 500; error: string }

export interface AdvanceInput {
  orgId: string
  assignmentId: string
  programDayId: unknown
  /** The caller's local day — only used for the returned schedule. */
  date: string | null
}

/** The plan both writers apply: move the cursor from `expected` to `next`; `complete` when no later day exists. */
export interface CursorAdvancePlan {
  assignmentId: string
  expected: number
  next: number
  complete: boolean
}

export type CursorAdvancePlanResult =
  | { ok: true; plan: CursorAdvancePlan }
  | { ok: false; status: 400 | 409; error: 'invalid_program_day' | 'not_sequence' | 'not_active' | 'cursor_moved' }

/**
 * Pure decision (no DB): may `programDayId` advance this assignment's cursor right now, and to what?
 * The row is the current assignment, the program its days; `date` = the caller's local day.
 */
export function planCursorAdvance(
  program: Pick<ProgramDto, 'schedule_mode' | 'days'>,
  row: Pick<AssignmentRowRecord, 'id' | 'status' | 'start_date' | 'cursor_sequence_index'>,
  programDayId: unknown,
  date: string,
): CursorAdvancePlanResult {
  if (!isUuid(programDayId)) return { ok: false, status: 400, error: 'invalid_program_day' }
  if (program.schedule_mode !== 'sequence') return { ok: false, status: 400, error: 'not_sequence' }
  if (row.status !== 'active') return { ok: false, status: 409, error: 'not_active' }
  const schedule = computeSchedule(program as ProgramDto, { start_date: row.start_date, cursor_sequence_index: row.cursor_sequence_index }, date)
  const next = schedule.next
  if (!next || next.id !== programDayId || next.sequence_index === null) return { ok: false, status: 409, error: 'cursor_moved' }
  const newCursor = next.sequence_index
  const isLast = !program.days.some((d) => (d.sequence_index ?? 0) > newCursor)
  return { ok: true, plan: { assignmentId: row.id, expected: row.cursor_sequence_index, next: newCursor, complete: isLast } }
}

export async function advanceAssignmentCursor(supabase: SupabaseClient, input: AdvanceInput): Promise<AdvanceResult> {
  const { orgId, assignmentId } = input
  if (!isUuid(input.programDayId)) return { ok: false, status: 400, error: 'invalid_program_day' }
  const row = await readAssignmentRow(supabase, orgId, assignmentId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  const programs = await readProgramsWithDays(supabase, orgId, [row.program_id])
  const program = programs?.get(row.program_id)
  if (!programs) return { ok: false, status: 500, error: 'update_failed' }
  if (!program) return { ok: false, status: 404, error: 'not_found' }

  const planned = planCursorAdvance(program, row, input.programDayId, input.date ?? todayIso())
  if (!planned.ok) return planned
  const { plan } = planned

  const patch: Record<string, unknown> = { cursor_sequence_index: plan.next }
  if (plan.complete) {
    patch.status = 'completed'
    patch.ended_at = new Date().toISOString()
  }
  const { data, error } = await supabase
    .from('program_assignments')
    .update(patch)
    .eq('id', assignmentId)
    .eq('org_id', orgId)
    .eq('status', 'active')
    .eq('cursor_sequence_index', plan.expected)
    .select(ASSIGNMENT_COLUMNS)
    .maybeSingle()
  if (error) {
    console.error('[assignment] advance failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 409, error: 'cursor_moved' }
  const dto = await readAssignment(supabase, orgId, assignmentId, input.date)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, assignment: dto }
}
