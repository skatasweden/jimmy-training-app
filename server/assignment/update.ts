/**
 * PATCH an assignment's meta (coach only, D14). G5: the body is copied through WRITABLE_FIELDS
 * (start_date, notes) — status lives in status.ts, the plan queue in server/assignment-plan/,
 * org/program/athlete are never writable. Works on any status (a coach may fix the note on a
 * completed one). A new start date takes the plan with it: a weekly program's planned items move by
 * the whole weeks between the two start weeks, in the same transaction (assignment_move_start).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { daysBetween, mondayOf } from '../program-schedule/next.js'
import { readAssignment, readAssignmentRow } from './read.js'
import type { AssignmentDto } from './shared.js'
import { normalizePatch, WRITABLE_FIELDS } from './validate.js'

export type UpdateAssignmentResult =
  | { ok: true; assignment: AssignmentDto }
  | { ok: false; status: 400 | 404 | 500; error: string }

export async function updateAssignment(supabase: SupabaseClient, orgId: string, assignmentId: string, body: unknown, date: string | null): Promise<UpdateAssignmentResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'invalid_body' }
  const v = normalizePatch(pickAllowed(body as Record<string, unknown>, WRITABLE_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  const { start_date: startDate, ...patch } = v.value
  const fields: typeof patch & { paused_at?: string } = patch
  if (startDate !== undefined) {
    const row = await readAssignmentRow(supabase, orgId, assignmentId)
    if (!row) return { ok: false, status: 404, error: 'not_found' }
    const program = await supabase.from('programs').select('schedule_mode').eq('id', row.program_id).maybeSingle()
    const moved = program.error ? program : await supabase.rpc('assignment_move_start', {
      p_assignment_id: assignmentId,
      p_org_id: orgId,
      p_start_date: startDate,
      p_shift_days: program.data?.schedule_mode === 'weekly' ? daysBetween(mondayOf(row.start_date), mondayOf(startDate)) : 0,
    })
    if (moved.error) {
      console.error('[assignment] move start failed', moved.error.message)
      return { ok: false, status: 500, error: 'update_failed' }
    }
    // The date just chosen is right as of today: a resume later moves the plan by the weeks from here, not by the weeks before.
    if (row.status === 'paused') fields.paused_at = new Date().toISOString()
  }
  if (Object.keys(fields).length > 0) {
    const { data, error } = await supabase
      .from('program_assignments')
      .update(fields)
      .eq('id', assignmentId)
      .eq('org_id', orgId)
      .select('id')
      .maybeSingle()
    if (error) {
      console.error('[assignment] update failed', error.message)
      return { ok: false, status: 500, error: 'update_failed' }
    }
    if (!data) return { ok: false, status: 404, error: 'not_found' }
  }
  const dto = await readAssignment(supabase, orgId, assignmentId, date)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, assignment: dto }
}
