/**
 * "Starta om passet" (spec 2026-12-23-supersets-one-program-design.md §D): the session in progress
 * is thrown away exactly like a discard (abandoned + soft-deleted, restorable) and a new one of the
 * same workout starts, in ONE transaction (RPC session_restart) — for the same plan item, with no
 * sets, no swaps and the plan's order.
 *
 * The snapshot is built again from the LIVE workout and the person's abilities now, so a workout
 * fixed a minute ago is the fixed one; `day` and `program` are copied from the old snapshot. A
 * workout that is gone starts again as it was (the RPC then copies the old snapshot). A correction
 * is never restarted: it starts from the original's sets. Self-only (route).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { effectiveAbilities } from '../ability/read.js'
import { discardSessionDraft } from '../social/post.js'
import { readWorkout } from '../workout/read.js'
import { readSession, readSessionRow } from './read.js'
import { buildSnapshot, readSnapshot, type Snapshot } from './snapshot.js'
import type { SessionDto } from './shared.js'

export type RestartResult =
  | { ok: true; session: SessionDto }
  | { ok: false; status: 404 | 409 | 500; error: string; message?: string }

const NOT_IN_PROGRESS: RestartResult = { ok: false, status: 409, error: 'not_in_progress', message: 'Only a session in progress can be started over.' }
const IS_CORRECTION: RestartResult = { ok: false, status: 409, error: 'is_correction', message: 'This session corrects a finished one, so it cannot be started over. Discard it and correct the finished session again.' }

export async function restartSession(supabase: SupabaseClient, orgId: string, sessionId: string): Promise<RestartResult> {
  const row = await readSessionRow(supabase, orgId, sessionId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'in_progress') return NOT_IN_PROGRESS
  if (row.corrects_session_id) return IS_CORRECTION

  let snapshot: Snapshot | null = null
  const workout = row.workout_id ? await readWorkout(supabase, orgId, row.workout_id) : null
  if (workout) {
    const abilities = await effectiveAbilities(supabase, orgId, row.athlete_user_id, workout.rows)
    if (!abilities) return { ok: false, status: 500, error: 'create_failed' }
    const old = readSnapshot(row.prescription_snapshot)
    snapshot = { ...buildSnapshot(workout, null, null, null, abilities), day: old.day, program: old.program }
  }

  const { data, error } = await supabase.rpc('session_restart', { p_session_id: sessionId, p_org_id: orgId, p_snapshot: snapshot })
  if (error || typeof data !== 'string') {
    if (error?.message.includes('session_not_in_progress')) return NOT_IN_PROGRESS // lost the race with complete / discard
    if (error?.message.includes('session_is_correction')) return IS_CORRECTION
    console.error('[session] restart failed', error?.message)
    return { ok: false, status: 500, error: 'create_failed' }
  }
  await discardSessionDraft(supabase, row.athlete_user_id, sessionId)
  const dto = await readSession(supabase, orgId, data)
  if (!dto) return { ok: false, status: 500, error: 'create_failed' }
  return { ok: true, session: dto }
}
