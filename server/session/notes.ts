/**
 * Change a session's own note and how hard it felt (RPE) directly (2026-12-16, the owner's list
 * §2) — no correction needed: neither is part of what was trained, so the sets, the times and
 * the date stay as they are. Works on a finished session (the DB guard lets exactly these two
 * columns change, migration 20261216000002) and on one still going. THE engine for app, /api/v1
 * and MCP. A key left out keeps its value; null clears it.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { readSession, readSessionRow } from './read.js'
import type { SessionDto } from './shared.js'
import { normalizeComplete } from './validate.js'

export const NOTE_FIELDS = ['athlete_notes', 'rpe_session', 'is_test'] as const

export type NotesResult =
  | { ok: true; session: SessionDto }
  | { ok: false; status: 400 | 404 | 409 | 500; error: string; message?: string }

export async function updateSessionNotes(supabase: SupabaseClient, orgId: string, sessionId: string, userId: string, body: unknown): Promise<NotesResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'invalid_body', message: 'Send { "athlete_notes"?: text | null, "rpe_session"?: 1–10 | null, "is_test"?: true | false }.' }
  const picked = pickAllowed(body as Record<string, unknown>, NOTE_FIELDS)
  if (Object.keys(picked).length === 0) return { ok: false, status: 400, error: 'no_valid_fields', message: 'Send athlete_notes, rpe_session and/or is_test.' }
  if ('is_test' in picked && typeof picked.is_test !== 'boolean') return { ok: false, status: 400, error: 'invalid_is_test', message: 'is_test is true (a test run: never counted in statistics, abilities or the feed) or false.' }
  const { is_test: _isTest, ...noteFields } = picked
  const v = normalizeComplete(noteFields)
  if (!v.ok) return { ok: false, status: 400, error: v.error, message: v.error === 'invalid_rpe' ? 'rpe_session is 1–10 in half steps, or null.' : undefined }

  const row = await readSessionRow(supabase, orgId, sessionId)
  if (!row || row.athlete_user_id.toLowerCase() !== userId.toLowerCase()) return { ok: false, status: 404, error: 'not_found' }
  if (row.status === 'abandoned') return { ok: false, status: 409, error: 'session_abandoned', message: 'An abandoned session has no note to change.' }

  const update: Record<string, unknown> = {}
  if ('athlete_notes' in picked) update.athlete_notes = v.value.athlete_notes
  if ('rpe_session' in picked) update.rpe_session = v.value.rpe_session
  if ('is_test' in picked) update.is_test = picked.is_test
  const { error } = await supabase.from('workout_sessions').update(update).eq('id', sessionId).eq('org_id', orgId).is('deleted_at', null)
  if (error) {
    console.error('[session] notes failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  const dto = await readSession(supabase, orgId, sessionId)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, session: dto }
}
