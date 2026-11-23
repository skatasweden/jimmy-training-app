/**
 * The verdict engine (D6): the athlete marks ONE snapshot row done / adjusted / skipped and the
 * row's set_logs are replaced as a whole through the RPC session_replace_row_logs (atomic,
 * idempotent — re-tapping replaces). What gets written is decided by derive.ts (pure). The
 * session must be in progress (409 not_in_progress) and the caller its athlete (the route
 * enforces self-only writes; the RPC's `status = 'in_progress'` guard is the second lock).
 *
 * The same engine logs ONE set at a time (logSet / removeSet) — what the training page does as the
 * athlete ticks sets off: the row's current logs are read, the one set is written into them
 * (derive.ts mergeSetLog) and the row is replaced through the same RPC.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { logForSet, logsForVerdict, mergeSetLog, type SetLogWrite } from './derive.js'
import { readSession, readSessionRow } from './read.js'
import { readSnapshot } from './snapshot.js'
import { LOG_COLUMNS, toLogDto, type SessionDto, type SetLogRecord } from './shared.js'
import { normalizeSetInput, normalizeVerdict, SET_FIELDS, VERDICT_FIELDS } from './validate.js'

export type VerdictResult =
  | { ok: true; session: SessionDto }
  | { ok: false; status: 400 | 404 | 409 | 500; error: string }

export async function recordRowVerdict(supabase: SupabaseClient, orgId: string, sessionId: string, position: number, body: unknown): Promise<VerdictResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'invalid_body' }
  const v = normalizeVerdict(pickAllowed(body as Record<string, unknown>, VERDICT_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }

  const row = await readSessionRow(supabase, orgId, sessionId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'in_progress') return { ok: false, status: 409, error: 'not_in_progress' }
  const snapshotRow = readSnapshot(row.prescription_snapshot).rows.find((r) => r.position === position)
  if (!snapshotRow) return { ok: false, status: 404, error: 'not_found' }

  const logs = logsForVerdict(snapshotRow, v.value)
  const { data, error } = await supabase.rpc('session_replace_row_logs', { p_session_id: sessionId, p_org_id: orgId, p_position: position, p_logs: logs })
  if (error) {
    console.error('[session] verdict failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (data !== true) return { ok: false, status: 409, error: 'not_in_progress' } // lost the race with complete/abandon
  const dto = await readSession(supabase, orgId, sessionId)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, session: dto }
}

/** The row's stored logs in the RPC's write shape (numeric columns come back as strings from PostgREST). */
async function readRowLogs(supabase: SupabaseClient, sessionId: string, position: number): Promise<SetLogWrite[] | null> {
  const { data, error } = await supabase.from('set_logs').select(LOG_COLUMNS).eq('session_id', sessionId).eq('position', position).order('set_number')
  if (error) {
    console.error('[session] row logs read failed', error.message)
    return null
  }
  return ((data ?? []) as unknown as SetLogRecord[]).map((r) => {
    const l = toLogDto(r)
    return {
      exercise_id: l.exercise_id, workout_exercise_id: l.workout_exercise_id, set_number: l.set_number, outcome: l.outcome,
      reps: l.reps, weight_kg: l.weight_kg, time_s: l.time_s, distance_m: l.distance_m, rpe: l.rpe, rir: l.rir,
      adjustment_note: l.adjustment_note, prescribed: l.prescribed,
    }
  })
}

/**
 * Log ONE set of a snapshot row (`body` null = remove that set's log). `{}` = done as prescribed;
 * any of reps / weight_kg / time_s / distance_m / rpe / rir replaces the prescribed value;
 * `{ skipped: true }` skips the set. Sets beyond the plan are allowed (an extra set).
 */
export async function logSet(supabase: SupabaseClient, orgId: string, sessionId: string, position: number, setNumber: number, body: unknown): Promise<VerdictResult> {
  let input = null
  if (body !== null) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'invalid_body' }
    const v = normalizeSetInput(pickAllowed(body as Record<string, unknown>, SET_FIELDS))
    if (!v.ok) return { ok: false, status: 400, error: v.error }
    input = v.value
  }

  const row = await readSessionRow(supabase, orgId, sessionId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'in_progress') return { ok: false, status: 409, error: 'not_in_progress' }
  const snapshotRow = readSnapshot(row.prescription_snapshot).rows.find((r) => r.position === position)
  if (!snapshotRow) return { ok: false, status: 404, error: 'not_found' }

  const existing = await readRowLogs(supabase, sessionId, position)
  if (!existing) return { ok: false, status: 500, error: 'update_failed' }
  const logs = mergeSetLog(existing, setNumber, input ? logForSet(snapshotRow, setNumber, input) : null)
  const { data, error } = await supabase.rpc('session_replace_row_logs', { p_session_id: sessionId, p_org_id: orgId, p_position: position, p_logs: logs })
  if (error) {
    console.error('[session] set log failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (data !== true) return { ok: false, status: 409, error: 'not_in_progress' }
  const dto = await readSession(supabase, orgId, sessionId)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, session: dto }
}
