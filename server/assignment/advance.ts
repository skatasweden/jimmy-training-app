/**
 * THE cursor engine (D10) — the only writer of `cursor_sequence_index`. Used by the athlete's
 * "Markera som klar" / rest-marker "Klar" today (POST …/advance) and by slice 7's session-complete.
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
import { readAssignment, readAssignmentRow } from './read.js'
import { ASSIGNMENT_COLUMNS, type AssignmentDto } from './shared.js'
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

export async function advanceAssignmentCursor(supabase: SupabaseClient, input: AdvanceInput): Promise<AdvanceResult> {
  const { orgId, assignmentId } = input
  if (!isUuid(input.programDayId)) return { ok: false, status: 400, error: 'invalid_program_day' }
  const row = await readAssignmentRow(supabase, orgId, assignmentId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  const programs = await readProgramsWithDays(supabase, orgId, [row.program_id])
  const program = programs?.get(row.program_id)
  if (!programs) return { ok: false, status: 500, error: 'update_failed' }
  if (!program) return { ok: false, status: 404, error: 'not_found' }
  if (program.schedule_mode !== 'sequence') return { ok: false, status: 400, error: 'not_sequence' }
  if (row.status !== 'active') return { ok: false, status: 409, error: 'not_active' }

  const schedule = computeSchedule(program, { start_date: row.start_date, cursor_sequence_index: row.cursor_sequence_index }, input.date ?? todayIso())
  const next = schedule.next
  if (!next || next.id !== input.programDayId || next.sequence_index === null) return { ok: false, status: 409, error: 'cursor_moved' }
  const newCursor = next.sequence_index
  const isLast = !program.days.some((d) => (d.sequence_index ?? 0) > newCursor)

  const patch: Record<string, unknown> = { cursor_sequence_index: newCursor }
  if (isLast) {
    patch.status = 'completed'
    patch.ended_at = new Date().toISOString()
  }
  const { data, error } = await supabase
    .from('program_assignments')
    .update(patch)
    .eq('id', assignmentId)
    .eq('org_id', orgId)
    .eq('status', 'active')
    .eq('cursor_sequence_index', row.cursor_sequence_index)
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
