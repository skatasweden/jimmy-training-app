/**
 * Read side: the coach list (every session in the org, filterable), "mine" (the caller's — the
 * history page and the in-progress probe) and one session with snapshot + logs. Every query
 * carries `org_id = :orgId` AND `deleted_at IS NULL` (tenant lock; superseded corrections are
 * hidden); the athlete boundary (G6) is applied here for the list (own rows only) and by
 * requireBoundOwnedObject for the id routes.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { signCovers } from '../media/cover.js'
import type { MediaObject } from '../media/engine.js'
import {
  LOG_COLUMNS, SESSION_COLUMNS, toSessionDto, toSessionSummaryDto,
  type SessionDto, type SessionRowRecord, type SessionSummaryDto, type SetLogRecord,
} from './shared.js'
import type { SessionStatus } from './validate.js'

export interface SessionListFilters {
  athleteUserId?: string
  assignmentId?: string
  status?: SessionStatus | null
  limit: number
  /** Rows to skip (v1 pagination). Default 0. */
  offset?: number
  /** started_at ≥ from / ≤ to (ISO 8601) — the v1 `from`/`to` filters. */
  from?: string
  to?: string
}

async function displayNames(supabase: SupabaseClient, userIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const unique = [...new Set(userIds)]
  if (unique.length === 0) return out
  const { data } = await supabase.from('user_profiles').select('id, display_name').in('id', unique)
  for (const p of data ?? []) out.set(p.id as string, (p.display_name as string | null) ?? '')
  return out
}

/** The (position, outcome) pairs of many sessions in ONE query — the summary needs distinct positions. */
async function outcomesBySession(supabase: SupabaseClient, sessionIds: string[]): Promise<Map<string, Array<{ position: number; outcome: SetLogRecord['outcome'] }>> | null> {
  const out = new Map<string, Array<{ position: number; outcome: SetLogRecord['outcome'] }>>()
  if (sessionIds.length === 0) return out
  const { data, error } = await supabase.from('set_logs').select('session_id, position, outcome').in('session_id', sessionIds)
  if (error) {
    console.error('[session] logs summary failed', error.message)
    return null
  }
  for (const l of (data ?? []) as Array<{ session_id: string; position: number; outcome: SetLogRecord['outcome'] }>) {
    const list = out.get(l.session_id) ?? []
    list.push({ position: l.position, outcome: l.outcome })
    out.set(l.session_id, list)
  }
  return out
}

/**
 * The org's sessions (coach) or — when `selfUserId` is given — only that user's rows. Newest
 * first; in-progress rows are simply the newest by construction (one at a time).
 */
export async function listSessions(supabase: SupabaseClient, orgId: string, filters: SessionListFilters, selfUserId: string | null): Promise<SessionSummaryDto[] | null> {
  let query = supabase.from('workout_sessions').select(SESSION_COLUMNS).eq('org_id', orgId).is('deleted_at', null)
  const athlete = selfUserId ?? filters.athleteUserId
  if (athlete) query = query.eq('athlete_user_id', athlete)
  if (filters.assignmentId) query = query.eq('assignment_id', filters.assignmentId)
  if (filters.status) query = query.eq('status', filters.status)
  if (filters.from) query = query.gte('started_at', filters.from)
  if (filters.to) query = query.lte('started_at', filters.to)
  const offset = filters.offset ?? 0
  const { data, error } = await query.order('started_at', { ascending: false }).range(offset, offset + filters.limit - 1)
  if (error) {
    console.error('[session] list failed', error.message)
    return null
  }
  const rows = (data ?? []) as unknown as SessionRowRecord[]
  const outcomes = await outcomesBySession(supabase, rows.map((r) => r.id))
  if (!outcomes) return null
  const names = await displayNames(supabase, rows.map((r) => r.athlete_user_id))
  return rows.map((row) => toSessionSummaryDto(row, { displayName: names.get(row.athlete_user_id) ?? '', logs: outcomes.get(row.id) ?? [] }))
}

/** The caller's sessions in the org (history + the in-progress probe). */
export async function listMySessions(supabase: SupabaseClient, orgId: string, userId: string, filters: Omit<SessionListFilters, 'athleteUserId'>): Promise<SessionSummaryDto[] | null> {
  return listSessions(supabase, orgId, filters, userId)
}

/** The raw live row inside `orgId` (any status), or null. Used by the mutation engines after the route bound the id. */
export async function readSessionRow(supabase: SupabaseClient, orgId: string, sessionId: string): Promise<SessionRowRecord | null> {
  const { data, error } = await supabase.from('workout_sessions').select(SESSION_COLUMNS).eq('id', sessionId).eq('org_id', orgId).is('deleted_at', null).maybeSingle()
  if (error) {
    console.error('[session] read failed', error.message)
    return null
  }
  return (data as unknown as SessionRowRecord | null) ?? null
}

/** The raw logs of a session (ordered). null on a DB error. */
export async function readLogs(supabase: SupabaseClient, sessionId: string): Promise<SetLogRecord[] | null> {
  const { data, error } = await supabase.from('set_logs').select(LOG_COLUMNS).eq('session_id', sessionId).order('position').order('set_number')
  if (error) {
    console.error('[session] logs read failed', error.message)
    return null
  }
  return (data ?? []) as unknown as SetLogRecord[]
}

/** One session with snapshot, logs and athlete name. */
export async function readSession(supabase: SupabaseClient, orgId: string, sessionId: string): Promise<SessionDto | null> {
  const row = await readSessionRow(supabase, orgId, sessionId)
  if (!row) return null
  const logs = await readLogs(supabase, sessionId)
  if (!logs) return null
  const names = await displayNames(supabase, [row.athlete_user_id])
  return toSessionDto(row, { displayName: names.get(row.athlete_user_id) ?? '', logs, workoutCoverUrl: await workoutCoverUrl(supabase, orgId, row.workout_id) })
}

/**
 * The live workout's cover, signed (slice 3b hero on the session page). Org-filtered (tenant lock),
 * NOT deleted_at-filtered: a soft-deleted workout's cover is still the truthful image of the pass.
 */
async function workoutCoverUrl(supabase: SupabaseClient, orgId: string, workoutId: string | null): Promise<string | null> {
  if (!workoutId) return null
  const { data } = await supabase.from('workouts').select('cover').eq('id', workoutId).eq('org_id', orgId).maybeSingle()
  const cover = (data as { cover: MediaObject | null } | null)?.cover ?? null
  if (!cover?.path) return null
  return (await signCovers(supabase, [cover])).get(cover.path) ?? null
}

/** The caller's in-progress session in the org, if any (D3 — the 409 body carries its id). */
export async function findOpenSessionId(supabase: SupabaseClient, orgId: string, userId: string): Promise<string | null> {
  const { data } = await supabase.from('workout_sessions').select('id').eq('org_id', orgId).eq('athlete_user_id', userId).eq('status', 'in_progress').is('deleted_at', null).maybeSingle()
  return (data as { id: string } | null)?.id ?? null
}
