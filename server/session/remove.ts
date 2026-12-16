/**
 * Delete a logged session from your history — and take it back (2026-12-16, the owner's list §2).
 *
 * THE engine for every path (app, /api/v1, MCP). A delete is soft (`deleted_at`, CLAUDE.md:
 * logged training is never hard-deleted), so it can always be undone. Everything that counts
 * training reads live rows only — statistics, the feed, the estimated max from the logs — so a
 * deleted session stops counting at once and counts again when restored; nothing is recalculated
 * or stored. The plan is left as it is (the item the session finished stays done).
 *
 * A correction also soft-deletes the session it replaces. Such a replaced session is not "yours
 * to restore": it has a successor (`corrects_session_id` points at it) and stays hidden.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { listSessions, readSession } from './read.js'
import { SESSION_COLUMNS, type SessionDto, type SessionRowRecord, type SessionSummaryDto } from './shared.js'

export type RemoveResult =
  | { ok: true; id: string }
  | { ok: false; status: 404 | 409 | 500; error: string; message?: string }

export type RestoreResult =
  | { ok: true; session: SessionDto }
  | { ok: false; status: 404 | 409 | 500; error: string; message?: string }

async function readAnyRow(supabase: SupabaseClient, orgId: string, sessionId: string): Promise<SessionRowRecord | null> {
  const { data } = await supabase.from('workout_sessions').select(SESSION_COLUMNS).eq('id', sessionId).eq('org_id', orgId).maybeSingle()
  return (data as unknown as SessionRowRecord | null) ?? null
}

const own = (row: SessionRowRecord, userId: string) => row.athlete_user_id.toLowerCase() === userId.toLowerCase()

export async function deleteSession(supabase: SupabaseClient, orgId: string, sessionId: string, userId: string): Promise<RemoveResult> {
  const row = await readAnyRow(supabase, orgId, sessionId)
  if (!row || !own(row, userId) || row.deleted_at) return { ok: false, status: 404, error: 'not_found' }
  if (row.status === 'in_progress') {
    return { ok: false, status: 409, error: 'session_in_progress', message: 'The session is still going: finish it, or abandon it (POST …/abandon) to throw it away.' }
  }
  const { data, error } = await supabase
    .from('workout_sessions')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', sessionId).eq('org_id', orgId).is('deleted_at', null)
    .select('id').maybeSingle()
  if (error) {
    console.error('[session] delete failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, id: sessionId }
}

/** Ids among `ids` that a correction replaced (they have a successor). */
async function supersededIds(supabase: SupabaseClient, ids: string[]): Promise<Set<string> | null> {
  if (ids.length === 0) return new Set()
  const { data, error } = await supabase.from('workout_sessions').select('corrects_session_id').in('corrects_session_id', ids)
  if (error) return null
  return new Set((data ?? []).map((r) => (r as { corrects_session_id: string }).corrects_session_id))
}

export async function restoreSession(supabase: SupabaseClient, orgId: string, sessionId: string, userId: string): Promise<RestoreResult> {
  const row = await readAnyRow(supabase, orgId, sessionId)
  if (!row || !own(row, userId) || !row.deleted_at) return { ok: false, status: 404, error: 'not_found' }
  const replaced = await supersededIds(supabase, [sessionId])
  if (!replaced) return { ok: false, status: 500, error: 'update_failed' }
  if (replaced.has(sessionId)) {
    return { ok: false, status: 409, error: 'session_replaced', message: 'This session was replaced by a correction; restore the correction instead.' }
  }
  const { error } = await supabase.from('workout_sessions').update({ deleted_at: null }).eq('id', sessionId).eq('org_id', orgId)
  if (error) {
    console.error('[session] restore failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  const dto = await readSession(supabase, orgId, sessionId)
  if (!dto) return { ok: false, status: 500, error: 'update_failed' }
  return { ok: true, session: dto }
}

/** Your deleted sessions, newest first — the ones you can restore (replaced originals left out). */
export async function listDeletedSessions(supabase: SupabaseClient, orgId: string, userId: string, limit: number): Promise<SessionSummaryDto[] | null> {
  const rows = await listSessions(supabase, orgId, { deleted: true, limit: Math.min(200, limit * 2) }, userId)
  if (!rows) return null
  const replaced = await supersededIds(supabase, rows.map((r) => r.id))
  if (!replaced) return null
  return rows.filter((r) => !replaced.has(r.id)).slice(0, limit)
}
