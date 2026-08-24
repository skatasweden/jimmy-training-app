/**
 * Remove an item the athlete/coach ADDED (spec §3 remove.ts): only planned + source <> 'program'.
 * Template items are skipped, never removed — the queue always tells the truth about the template.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAssignment, readAssignmentRow } from '../assignment/read.js'
import { mergeOrder } from './order.js'
import type { PlanMutationResult } from './finish.js'

interface FullRow { id: string; position: number; status: 'planned' | 'done' | 'skipped'; program_day_id: string | null; workout_id: string | null; scheduled_date: string | null; is_optional: boolean; label: string | null; notes: string | null; source: string }

export async function removePlanItem(
  supabase: SupabaseClient,
  orgId: string,
  assignmentId: string,
  itemId: string,
  date: string | null,
): Promise<PlanMutationResult> {
  const row = await readAssignmentRow(supabase, orgId, assignmentId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'active') return { ok: false, status: 409, error: 'not_active' }

  const read = await supabase
    .from('assignment_plan_items')
    .select('id, position, status, program_day_id, workout_id, scheduled_date, is_optional, label, notes, source')
    .eq('assignment_id', assignmentId).eq('org_id', orgId)
    .order('position', { ascending: true })
  if (read.error) {
    console.error('[assignment-plan] remove items read failed', read.error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  const items = (read.data ?? []) as unknown as FullRow[]
  const target = items.find((i) => i.id === itemId)
  // a missing/foreign item is just as "not removable" as a template row — the assignment bind
  // owns 404s; anything item-level inside a bound assignment answers 409 (controller ruling).
  if (!target || target.status !== 'planned' || target.source === 'program') return { ok: false, status: 409, error: 'item_not_removable' }

  const rest = items.filter((i) => i.id !== itemId)
  const order = mergeOrder(rest, rest.filter((i) => i.status === 'planned').map((i) => i.id)) as string[]
  const byId = new Map(rest.map((i) => [i.id, i]))
  const payload = order.map((id, i) => {
    const it = byId.get(id) as FullRow
    return it.status === 'planned'
      ? { id, position: i + 1, status: 'planned', program_day_id: it.program_day_id, workout_id: it.workout_id, scheduled_date: it.scheduled_date, is_optional: it.is_optional, label: it.label, notes: it.notes, source: it.source }
      : { id, position: i + 1, status: it.status }
  })
  const applied = await supabase.rpc('plan_apply_items', { p_assignment_id: assignmentId, p_org_id: orgId, p_expected_version: row.plan_version, p_items: payload })
  if (applied.error) {
    if (applied.error.message.includes('plan_changed')) return { ok: false, status: 409, error: 'plan_changed' }
    console.error('[assignment-plan] remove failed', applied.error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (applied.data === false) return { ok: false, status: 404, error: 'not_found' } // assignment row gone between the read above and the RPC
  const dto = await readAssignment(supabase, orgId, assignmentId, date)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, assignment: dto }
}
