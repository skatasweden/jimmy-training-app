/**
 * Abandon (D10): in_progress → abandoned, logs kept (visible in history as "Avbrutet"). The
 * UPDATE is guarded by the current status so a racing complete/abandon cannot both win. Terminal
 * states are final → 409 invalid_transition.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readSession, readSessionRow } from './read.js'
import type { SessionDto } from './shared.js'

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
  const dto = await readSession(supabase, orgId, sessionId)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, session: dto }
}
