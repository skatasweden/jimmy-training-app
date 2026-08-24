/**
 * PATCH an assignment's meta (coach only, D14). G5: the body is copied through WRITABLE_FIELDS
 * (start_date, notes) — status lives in status.ts, the plan queue in server/assignment-plan/,
 * org/program/athlete are never writable. Works on any status (a coach may fix the note on a
 * completed one).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { readAssignment } from './read.js'
import type { AssignmentDto } from './shared.js'
import { normalizePatch, WRITABLE_FIELDS } from './validate.js'

export type UpdateAssignmentResult =
  | { ok: true; assignment: AssignmentDto }
  | { ok: false; status: 400 | 404 | 500; error: string }

export async function updateAssignment(supabase: SupabaseClient, orgId: string, assignmentId: string, body: unknown, date: string | null): Promise<UpdateAssignmentResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'invalid_body' }
  const v = normalizePatch(pickAllowed(body as Record<string, unknown>, WRITABLE_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  const { data, error } = await supabase
    .from('program_assignments')
    .update(v.value)
    .eq('id', assignmentId)
    .eq('org_id', orgId)
    .select('id')
    .maybeSingle()
  if (error) {
    console.error('[assignment] update failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 404, error: 'not_found' }
  const dto = await readAssignment(supabase, orgId, assignmentId, date)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, assignment: dto }
}
