/**
 * Reorder (spec §3): the client sends the full ordered list of PLANNED item ids + the plan_version
 * it last saw. mergeOrder() keeps finished items at their rank (DV1); plan_apply_items applies the
 * whole list atomically under the version guard. Any staleness — version, id set, raced write —
 * is ONE answer: 409 plan_changed (the client rolls back, refetches, shows the calm sentence).
 *
 * plan_apply_items upserts PLANNED rows from the payload (see the migration): a {id, position}-only
 * entry would NULL out the row's other fields on that upsert. So planned rows carry the FULL field
 * set here; only finished rows are the {id, position, status} position-only shape.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAssignment, readAssignmentRow } from '../assignment/read.js'
import { mergeOrder } from './order.js'
import type { PlanMutationResult } from './finish.js'

interface OrderRowRecord {
  id: string
  position: number
  status: 'planned' | 'done' | 'skipped'
  program_day_id: string | null
  workout_id: string | null
  scheduled_date: string | null
  is_optional: boolean
  label: string | null
  notes: string | null
  source: string
}

export async function reorderPlanItems(
  supabase: SupabaseClient,
  orgId: string,
  assignmentId: string,
  itemIds: string[],
  planVersion: number,
  date: string | null,
): Promise<PlanMutationResult> {
  const row = await readAssignmentRow(supabase, orgId, assignmentId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'active') return { ok: false, status: 409, error: 'not_active' }
  if (row.plan_version !== planVersion) return { ok: false, status: 409, error: 'plan_changed' }

  const { data, error } = await supabase
    .from('assignment_plan_items')
    .select('id, position, status, program_day_id, workout_id, scheduled_date, is_optional, label, notes, source')
    .eq('assignment_id', assignmentId)
    .eq('org_id', orgId)
    .order('position', { ascending: true })
  if (error) {
    console.error('[assignment-plan] reorder read failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  const items = (data ?? []) as unknown as OrderRowRecord[]
  const order = mergeOrder(items, itemIds)
  if (!order) return { ok: false, status: 409, error: 'plan_changed' }

  const byId = new Map(items.map((i) => [i.id, i]))
  const payload = order.map((id, i) => {
    const it = byId.get(id) as OrderRowRecord
    return it.status === 'planned'
      ? { id, position: i + 1, status: 'planned', program_day_id: it.program_day_id, workout_id: it.workout_id, scheduled_date: it.scheduled_date, is_optional: it.is_optional, label: it.label, notes: it.notes, source: it.source }
      : { id, position: i + 1, status: it.status }
  })
  const applied = await supabase.rpc('plan_apply_items', {
    p_assignment_id: assignmentId,
    p_org_id: orgId,
    p_expected_version: planVersion,
    p_items: payload,
  })
  if (applied.error) {
    if (applied.error.message.includes('plan_changed')) return { ok: false, status: 409, error: 'plan_changed' }
    console.error('[assignment-plan] reorder apply failed', applied.error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (applied.data === false) return { ok: false, status: 404, error: 'not_found' } // assignment row gone between the read above and the RPC
  const dto = await readAssignment(supabase, orgId, assignmentId, date)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, assignment: dto }
}
