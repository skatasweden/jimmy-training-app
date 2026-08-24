/**
 * Complete a session (D8) — ONE atomic RPC `session_complete`: the session becomes completed;
 * IF the session was started from a plan item (the athlete's queue — server/assignment-plan/) AND
 * this is not a correction, that item finishes `done` in the SAME transaction (the queue rule: a
 * session started from an item completes THAT item — starting a non-next item is allowed, and
 * completing it never touches any other item); IF the session corrects an older one, that one is
 * soft-deleted in the same transaction. Weekly / sequence / ad hoc all go through the same rule —
 * there is no cursor any more. The RPC is TOLERANT: a race (the item was skipped/resynced away
 * meanwhile) is silently skipped, never rolled back — a logged workout must never be lost.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { readSession, readSessionRow } from './read.js'
import type { SessionDto } from './shared.js'
import { COMPLETE_FIELDS, normalizeComplete } from './validate.js'

export type CompleteResult =
  | { ok: true; session: SessionDto }
  | { ok: false; status: 400 | 404 | 409 | 500; error: string }

export async function completeSession(supabase: SupabaseClient, orgId: string, sessionId: string, body: unknown, date: string | null): Promise<CompleteResult> {
  const raw = body === null || body === undefined ? {} : body
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, status: 400, error: 'invalid_body' }
  const v = normalizeComplete(pickAllowed(raw as Record<string, unknown>, COMPLETE_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }

  const row = await readSessionRow(supabase, orgId, sessionId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'in_progress') return { ok: false, status: 409, error: 'not_in_progress' }

  // Queue rule: a session started from a plan item completes THAT item — in the same transaction,
  // tolerant to races (the RPC skips silently when the item is no longer planned). Corrections
  // never touch the plan (the original session already finished the item).
  let advance: { item_id: string; assignment_id: string } | null = null
  if (row.assignment_id && row.plan_item_id && !row.corrects_session_id) {
    advance = { item_id: row.plan_item_id, assignment_id: row.assignment_id }
  }

  const { error } = await supabase.rpc('session_complete', {
    p_session_id: sessionId,
    p_org_id: orgId,
    p_athlete_notes: v.value.athlete_notes,
    p_rpe: v.value.rpe_session,
    p_advance: advance,
    p_supersedes: row.corrects_session_id,
  })
  if (error) {
    if (error.message.includes('session_not_in_progress')) return { ok: false, status: 409, error: 'not_in_progress' }
    console.error('[session] complete failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  const dto = await readSession(supabase, orgId, sessionId)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, session: dto }
}
