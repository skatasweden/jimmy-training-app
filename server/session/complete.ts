/**
 * Complete a session (D8) — ONE atomic RPC `session_complete`: the session becomes completed;
 * IF the session was started from a plan item (the athlete's queue — server/assignment-plan/) AND
 * this is not a correction, that item finishes `done` in the SAME transaction (the queue rule: a
 * session started from an item completes THAT item — starting a non-next item is allowed, and
 * completing it never touches any other item); IF the session corrects an older one, that one is
 * soft-deleted in the same transaction AND (fix round 1, IMPORTANT 2) the plan item's `session_id`
 * is re-pointed at the correction — the original is gone, so the athlete's queue must never keep
 * linking to a 404. Weekly / sequence / ad hoc all go through the same rule — there is no cursor
 * any more. The RPC is TOLERANT: a race (the item was skipped/resynced away meanwhile) is silently
 * skipped, never rolled back — a logged workout must never be lost.
 *
 * `athlete_notes` / `rpe_session`: a key the body leaves out keeps what the session already holds
 * (a correction starts with the original's — server/session/correct.ts); `null` clears it.
 *
 * The POST (social 2026-11-26 §5.4): the same RPC creates the session's post with `description`
 * (what followers see; never the secret `athlete_notes`). Left out, a correction keeps the
 * original's description; anything else starts with an empty one. A correction also takes over
 * the original's images and videos (inside the RPC).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { readPostDescription } from '../social/post.js'
import { readSession, readSessionRow } from './read.js'
import type { SessionDto } from './shared.js'
import { finishTimes } from './times.js'
import { COMPLETE_FIELDS, normalizeComplete } from './validate.js'

export type CompleteResult =
  | { ok: true; session: SessionDto }
  | { ok: false; status: 400 | 404 | 409 | 500; error: string }

/**
 * `trainedOn` (YYYY-MM-DD, only the open API's import): the day the session was trained — it is
 * started and finished at noon UTC that day instead of now. A live session never takes it; a
 * live session that stood open for hours is dated by its logged sets instead (times.ts).
 */
export async function completeSession(supabase: SupabaseClient, orgId: string, sessionId: string, body: unknown, date: string | null, trainedOn: string | null = null): Promise<CompleteResult> {
  const raw = body === null || body === undefined ? {} : body
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, status: 400, error: 'invalid_body' }
  const picked = pickAllowed(raw as Record<string, unknown>, COMPLETE_FIELDS)
  const v = normalizeComplete(picked)
  if (!v.ok) return { ok: false, status: 400, error: v.error }

  const row = await readSessionRow(supabase, orgId, sessionId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'in_progress') return { ok: false, status: 409, error: 'not_in_progress' }

  // Queue rule: a session started from a plan item completes THAT item — in the same transaction,
  // tolerant to races (the RPC skips silently when the item is no longer planned). Corrections
  // never FINISH an item this way (the original session already did) — the RPC re-points the
  // item's session_id at the correction separately, via p_supersedes (IMPORTANT 2 fix).
  // Deliberate (MINOR 6, controller ruling): this fires even if the coach paused the assignment
  // mid-session — the athlete already did the work, and a session that was allowed to start and
  // run stays allowed to finish. This is NOT the old advance rule (which required `status = 'active'`
  // at the moment of the write); there is no such gate here by design.
  let advance: { item_id: string; assignment_id: string } | null = null
  if (row.assignment_id && row.plan_item_id && !row.corrects_session_id) {
    advance = { item_id: row.plan_item_id, assignment_id: row.assignment_id }
  }

  const description = 'description' in picked
    ? v.value.description
    : row.corrects_session_id ? await readPostDescription(supabase, row.corrects_session_id) : null

  let completedAt: string | null = null
  if (trainedOn) {
    completedAt = `${trainedOn}T12:00:00.000Z`
    const { error: dErr } = await supabase.from('workout_sessions').update({ started_at: completedAt }).eq('id', sessionId).eq('org_id', orgId).eq('status', 'in_progress')
    if (dErr) {
      console.error('[session] import date failed', dErr.message)
      return { ok: false, status: 500, error: 'update_failed' }
    }
  } else if (!row.corrects_session_id) {
    // A session that stood open gets the day it was trained (times.ts) — a correction keeps the original's.
    const { data: moments, error: mErr } = await supabase.from('set_logs').select('logged_at, time_s, outcome').eq('session_id', sessionId)
    if (mErr) {
      console.error('[session] finish times read failed', mErr.message)
      return { ok: false, status: 500, error: 'update_failed' }
    }
    const times = finishTimes(row.started_at, (moments ?? []) as Array<{ logged_at: string; time_s: number | null; outcome: string | null }>, new Date())
    completedAt = times.completed_at
    if (times.started_at) {
      const { error: sErr } = await supabase.from('workout_sessions').update({ started_at: times.started_at }).eq('id', sessionId).eq('org_id', orgId).eq('status', 'in_progress')
      if (sErr) {
        console.error('[session] finish start failed', sErr.message)
        return { ok: false, status: 500, error: 'update_failed' }
      }
    }
  }

  const { error } = await supabase.rpc('session_complete', {
    p_session_id: sessionId,
    p_org_id: orgId,
    p_athlete_notes: 'athlete_notes' in picked ? v.value.athlete_notes : row.athlete_notes,
    p_rpe: 'rpe_session' in picked ? v.value.rpe_session : row.rpe_session === null ? null : Number(row.rpe_session),
    p_advance: advance,
    p_supersedes: row.corrects_session_id,
    p_description: description,
    p_completed_at: completedAt,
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
