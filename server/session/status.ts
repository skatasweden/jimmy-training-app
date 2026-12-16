/**
 * Abandon (D10): in_progress → abandoned, logs kept (visible in history as "Avbrutet"). The
 * UPDATE is guarded by the current status so a racing complete/abandon cannot both win. Terminal
 * states are final → 409 invalid_transition.
 *
 * The session's never-shared post (social 2026-11-26 §5.4 — created by its first image/video) goes
 * with its files: only a completion shows a post, and an abandoned session takes no more media.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readSession, readSessionRow } from './read.js'
import type { SessionDto } from './shared.js'
import { discardSessionDraft } from '../social/post.js'

export type AbandonResult =
  | { ok: true; session: SessionDto }
  | { ok: false; status: 404 | 409 | 500; error: string }

export async function abandonSession(supabase: SupabaseClient, orgId: string, sessionId: string): Promise<AbandonResult> {
  const row = await readSessionRow(supabase, orgId, sessionId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'in_progress') return { ok: false, status: 409, error: 'invalid_transition' }
  const { data, error } = await supabase
    .from('workout_sessions')
    .update({ status: 'abandoned' })
    .eq('id', sessionId)
    .eq('org_id', orgId)
    .eq('status', 'in_progress')
    .select('id')
    .maybeSingle()
  if (error) {
    console.error('[session] abandon failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 409, error: 'invalid_transition' } // lost the race
  await discardSessionDraft(supabase, row.athlete_user_id, sessionId)
  const dto = await readSession(supabase, orgId, sessionId)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, session: dto }
}

export type DiscardResult =
  | { ok: true; id: string }
  | { ok: false; status: 404 | 409 | 500; error: string }

/**
 * "Släng passet" (2026-12-17, the owner's list §10): throw a session in progress away. It is
 * abandoned AND soft-deleted in the same statement — gone from history, statistics and the
 * estimated max, never hard-deleted (CLAUDE.md), so it can still be restored
 * (remove.ts restoreSession, the session's "Ångra"). Its draft post goes with its files, as on
 * an abandon.
 */
export async function discardSession(supabase: SupabaseClient, orgId: string, sessionId: string): Promise<DiscardResult> {
  const row = await readSessionRow(supabase, orgId, sessionId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'in_progress') return { ok: false, status: 409, error: 'invalid_transition' }
  const { data, error } = await supabase
    .from('workout_sessions')
    .update({ status: 'abandoned', deleted_at: new Date().toISOString() })
    .eq('id', sessionId).eq('org_id', orgId).eq('status', 'in_progress').is('deleted_at', null)
    .select('id').maybeSingle()
  if (error) {
    console.error('[session] discard failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 409, error: 'invalid_transition' }
  await discardSessionDraft(supabase, row.athlete_user_id, sessionId)
  return { ok: true, id: sessionId }
}
