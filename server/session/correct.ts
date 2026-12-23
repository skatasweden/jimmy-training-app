/**
 * Correction (D11): a NEW in-progress session that replaces a completed one — same snapshot and
 * refs, `corrects_session_id = source`, the source's logs COPIED as the starting point (the
 * athlete changes only what was wrong), and its `athlete_notes` / `rpe_session` carried over the same
 * way (completing the correction keeps them unless the body says otherwise), as is the test mark. The source stays untouched until the correction is
 * completed (session_complete soft-deletes it in the same transaction); an abandoned correction
 * loses nothing. The one-in-progress rule (D3) applies. Self-only (route).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readLogs, findOpenSessionId, readSession, readSessionRow } from './read.js'
import type { SessionDto } from './shared.js'

const UNIQUE_VIOLATION = '23505'

export type CorrectResult =
  | { ok: true; session: SessionDto }
  | { ok: false; status: 404 | 409 | 500; error: string; session_id?: string }

export async function correctSession(supabase: SupabaseClient, orgId: string, sourceId: string, actorUserId: string): Promise<CorrectResult> {
  const source = await readSessionRow(supabase, orgId, sourceId)
  if (!source) return { ok: false, status: 404, error: 'not_found' }
  if (source.status !== 'completed') return { ok: false, status: 409, error: 'invalid_transition' }
  const logs = await readLogs(supabase, sourceId)
  if (!logs) return { ok: false, status: 500, error: 'create_failed' }

  const { data, error } = await supabase
    .from('workout_sessions')
    .insert({
      org_id: orgId,
      athlete_user_id: actorUserId,
      assignment_id: source.assignment_id,
      program_day_id: source.program_day_id,
      plan_item_id: source.plan_item_id,
      workout_id: source.workout_id,
      prescription_snapshot: source.prescription_snapshot,
      // the order and the swapped exercises the person trained with (2026-12-17)
      row_order: source.row_order ?? null,
      row_swaps: source.row_swaps ?? {},
      // the blocks' scores: their set logs are copied below
      block_results: source.block_results ?? {},
      athlete_notes: source.athlete_notes,
      rpe_session: source.rpe_session,
      // a test stays a test: it counts nowhere, corrected or not
      is_test: source.is_test === true,
      corrects_session_id: source.id,
      // a correction keeps the original's date (completion keeps its finish time — session_complete)
      started_at: source.started_at,
    })
    .select('id')
    .single()
  if (error || !data) {
    if (error?.code === UNIQUE_VIOLATION) {
      const open = await findOpenSessionId(supabase, orgId, actorUserId)
      return { ok: false, status: 409, error: 'session_in_progress', session_id: open ?? undefined }
    }
    console.error('[session] correct failed', error?.message)
    return { ok: false, status: 500, error: 'create_failed' }
  }
  const newId = (data as { id: string }).id

  if (logs.length > 0) {
    // copy the source's logs (fresh ids, fresh logged_at) — grouped per position through the same RPC
    const positions = [...new Set(logs.map((l) => l.position))]
    for (const position of positions) {
      const rows = logs.filter((l) => l.position === position).map((l) => ({
        exercise_id: l.exercise_id, workout_exercise_id: l.workout_exercise_id, set_number: l.set_number, outcome: l.outcome,
        reps: l.reps, weight_kg: l.weight_kg, time_s: l.time_s, distance_m: l.distance_m, calories: l.calories ?? null, rpe: l.rpe, rir: l.rir,
        adjustment_note: l.adjustment_note, prescribed: l.prescribed,
      }))
      const { error: rErr } = await supabase.rpc('session_replace_row_logs', { p_session_id: newId, p_org_id: orgId, p_position: position, p_logs: rows })
      if (rErr) {
        console.error('[session] correct copy failed', rErr.message)
        return { ok: false, status: 500, error: 'create_failed' }
      }
    }
  }
  const dto = await readSession(supabase, orgId, newId)
  if (!dto) return { ok: false, status: 500, error: 'create_failed' }
  return { ok: true, session: dto }
}
