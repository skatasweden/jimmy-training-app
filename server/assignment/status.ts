/**
 * The status machine (D2): pause / resume / complete / cancel. The legal moves are TRANSITION_TABLE
 * (validate.ts); an illegal one is 409 invalid_transition. The UPDATE is guarded by the current
 * status (`.eq('status', from)`) so two racing transitions cannot both win. ended_at is set with
 * the terminal status in the same statement (DB CHECK keeps the pair consistent).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAssignment, readAssignmentRow } from './read.js'
import { ASSIGNMENT_COLUMNS, type AssignmentDto } from './shared.js'
import { isTerminal, TRANSITION_TABLE, type Transition } from './validate.js'

export type TransitionResult =
  | { ok: true; assignment: AssignmentDto }
  | { ok: false; status: 404 | 409 | 500; error: string }

export async function transitionAssignment(supabase: SupabaseClient, orgId: string, assignmentId: string, transition: Transition, date: string | null): Promise<TransitionResult> {
  const row = await readAssignmentRow(supabase, orgId, assignmentId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  const rule = TRANSITION_TABLE[transition]
  if (!rule.from.includes(row.status)) return { ok: false, status: 409, error: 'invalid_transition' }

  const { data, error } = await supabase
    .from('program_assignments')
    .update({ status: rule.to, ended_at: isTerminal(rule.to) ? new Date().toISOString() : null })
    .eq('id', assignmentId)
    .eq('org_id', orgId)
    .eq('status', row.status)
    .select(ASSIGNMENT_COLUMNS)
    .maybeSingle()
  if (error) {
    console.error('[assignment] transition failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 409, error: 'invalid_transition' } // lost the race
  const dto = await readAssignment(supabase, orgId, assignmentId, date)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, assignment: dto }
}
