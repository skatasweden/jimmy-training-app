/**
 * The verdict engine (D6): the athlete marks ONE snapshot row done / adjusted / skipped and the
 * row's set_logs are replaced as a whole through the RPC session_replace_row_logs (atomic,
 * idempotent — re-tapping replaces). What gets written is decided by derive.ts (pure). The
 * session must be in progress (409 not_in_progress) and the caller its athlete (the route
 * enforces self-only writes; the RPC's `status = 'in_progress'` guard is the second lock).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { logsForVerdict } from './derive.js'
import { readSession, readSessionRow } from './read.js'
import { readSnapshot } from './snapshot.js'
import type { SessionDto } from './shared.js'
import { normalizeVerdict, VERDICT_FIELDS } from './validate.js'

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
