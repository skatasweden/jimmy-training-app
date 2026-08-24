/**
 * planned → skipped | done (no session) — spec §3 skip.ts/done.ts, one engine file: both are the
 * SAME RPC plan_item_finish (guarded UPDATE + auto-complete in one transaction). "Gjort utanför
 * appen" is done-without-session BY DESIGN (athletes train outside the app); session-backed done
 * goes through session_complete (server/session/complete.ts), never through here.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAssignment, readAssignmentRow } from '../assignment/read.js'
import type { AssignmentDto } from '../assignment/shared.js'

export type PlanMutationResult =
  | { ok: true; assignment: AssignmentDto }
  | { ok: false; status: 400 | 404 | 409 | 500; error: string }

/** Shared pre-flight: the assignment must exist in the org and be active (plan DV5). */
export async function requireActiveAssignment(
  supabase: SupabaseClient,
  orgId: string,
  assignmentId: string,
): Promise<{ ok: true } | { ok: false; status: 404 | 409; error: string }> {
  const row = await readAssignmentRow(supabase, orgId, assignmentId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'active') return { ok: false, status: 409, error: 'not_active' }
  return { ok: true }
}

async function finish(
  supabase: SupabaseClient,
  orgId: string,
  assignmentId: string,
  itemId: string,
  status: 'done' | 'skipped',
  skipNote: string | null,
  date: string | null,
): Promise<PlanMutationResult> {
  const active = await requireActiveAssignment(supabase, orgId, assignmentId)
  if (!active.ok) return active
  const { error } = await supabase.rpc('plan_item_finish', {
    p_item_id: itemId,
    p_org_id: orgId,
    p_assignment_id: assignmentId,
    p_status: status,
    p_skip_note: skipNote,
    p_session_id: null,
  })
  if (error) {
    if (error.message.includes('item_not_planned')) return { ok: false, status: 409, error: 'item_not_planned' }
    console.error('[assignment-plan] finish failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  const dto = await readAssignment(supabase, orgId, assignmentId, date)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, assignment: dto }
}

export function skipPlanItem(supabase: SupabaseClient, orgId: string, assignmentId: string, itemId: string, reason: string | null, date: string | null): Promise<PlanMutationResult> {
  return finish(supabase, orgId, assignmentId, itemId, 'skipped', reason, date)
}

export function completePlanItem(supabase: SupabaseClient, orgId: string, assignmentId: string, itemId: string, date: string | null): Promise<PlanMutationResult> {
  return finish(supabase, orgId, assignmentId, itemId, 'done', null, date)
}
