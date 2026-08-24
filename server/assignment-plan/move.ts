/**
 * Weekly only (spec §3 move.ts): set the item's calendar date + scheduled_date_overridden so
 * template sync leaves the athlete's move alone. One guarded single-row UPDATE (the version
 * trigger bumps plan_version); sequence assignments answer 400 not_weekly.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAssignment, readAssignmentRow } from '../assignment/read.js'
import { readProgramsWithDays } from '../program/read.js'
import type { PlanMutationResult } from './finish.js'

export async function movePlanItem(
  supabase: SupabaseClient,
  orgId: string,
  assignmentId: string,
  itemId: string,
  scheduledDate: string,
  date: string | null,
): Promise<PlanMutationResult> {
  const row = await readAssignmentRow(supabase, orgId, assignmentId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'active') return { ok: false, status: 409, error: 'not_active' }
  const programs = await readProgramsWithDays(supabase, orgId, [row.program_id])
  const program = programs?.get(row.program_id)
  if (!programs) return { ok: false, status: 500, error: 'update_failed' }
  if (!program) return { ok: false, status: 404, error: 'not_found' }
  if (program.schedule_mode !== 'weekly') return { ok: false, status: 400, error: 'not_weekly' }

  const { data, error } = await supabase
    .from('assignment_plan_items')
    .update({ scheduled_date: scheduledDate, scheduled_date_overridden: true })
    .eq('id', itemId)
    .eq('assignment_id', assignmentId)
    .eq('org_id', orgId)
    .eq('status', 'planned')
    .select('id')
    .maybeSingle()
  if (error) {
    console.error('[assignment-plan] move failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 409, error: 'item_not_planned' }
  const dto = await readAssignment(supabase, orgId, assignmentId, date)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, assignment: dto }
}
