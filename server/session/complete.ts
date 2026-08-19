/**
 * Complete a session (D8/D9) — ONE atomic RPC `session_complete`: the session becomes completed;
 * IF the session was started from an assignment day that is the CURRENT next day of an active
 * sequence assignment, the cursor moves in the same transaction (the plan comes from
 * server/assignment/advance.ts planCursorAdvance — the ONE decider); IF the session corrects an
 * older one, that one is soft-deleted in the same transaction. Weekly / ad hoc / a redone day /
 * a paused assignment → the session completes without touching the cursor (not an error). A raced
 * cursor_moved rolls everything back → 409; the client retries and the server re-plans.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { planCursorAdvance } from '../assignment/advance.js'
import { readAssignmentRow } from '../assignment/read.js'
import { pickAllowed } from '../middleware/org-access.js'
import { todayIso } from '../program-schedule/next.js'
import { readProgramsWithDays } from '../program/read.js'
import { readSession, readSessionRow } from './read.js'
import type { SessionDto } from './shared.js'
import { COMPLETE_FIELDS, normalizeComplete } from './validate.js'

export type CompleteResult =
  | { ok: true; session: SessionDto }
  | { ok: false; status: 400 | 404 | 409 | 500; error: string }

/** The jsonb the RPC applies (guarded UPDATE of program_assignments). */
interface AdvancePayload {
  assignment_id: string
  expected_cursor: number
  new_cursor: number
  complete: boolean
}

export async function completeSession(supabase: SupabaseClient, orgId: string, sessionId: string, body: unknown, date: string | null): Promise<CompleteResult> {
  const raw = body === null || body === undefined ? {} : body
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, status: 400, error: 'invalid_body' }
  const v = normalizeComplete(pickAllowed(raw as Record<string, unknown>, COMPLETE_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }

  const row = await readSessionRow(supabase, orgId, sessionId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'in_progress') return { ok: false, status: 409, error: 'not_in_progress' }

  // D9: does this completion move the assignment cursor?
  let advance: AdvancePayload | null = null
  if (row.assignment_id && row.program_day_id) {
    const a = await readAssignmentRow(supabase, orgId, row.assignment_id)
    if (a && a.athlete_user_id === row.athlete_user_id && a.status === 'active') {
      const programs = await readProgramsWithDays(supabase, orgId, [a.program_id])
      const p = programs?.get(a.program_id)
      if (p && p.schedule_mode === 'sequence') {
        const planned = planCursorAdvance(p, a, row.program_day_id, date ?? todayIso())
        // not the current next (a redo, skipped ahead, or already advanced) → complete without moving
        if (planned.ok) advance = { assignment_id: a.id, expected_cursor: planned.plan.expected, new_cursor: planned.plan.next, complete: planned.plan.complete }
      }
    }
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
    if (error.message.includes('cursor_moved')) return { ok: false, status: 409, error: 'cursor_moved' }
    if (error.message.includes('session_not_in_progress')) return { ok: false, status: 409, error: 'not_in_progress' }
    console.error('[session] complete failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  const dto = await readSession(supabase, orgId, sessionId)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, session: dto }
}
