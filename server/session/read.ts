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
import { readSessionSocial } from '../social/media.js'
import {
  LOG_COLUMNS, SESSION_COLUMNS, sessionSnapshot, toSessionDto, toSessionSummaryDto,
  type PreviousSets, type SessionDto, type SessionRowRecord, type SessionSummaryDto, type SetLogRecord,
} from './shared.js'
import type { SessionStatus } from './validate.js'

export interface SessionListFilters {
  /** true = the soft-deleted rows instead of the live ones. */
  deleted?: boolean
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

/** PostgREST answers at most 1000 rows (supabase/config.toml max_rows), so logs of many sessions are read in pages. */
const LOG_PAGE = 1000

/** The (position, outcome) pairs of many sessions — the summary needs distinct positions. */
async function outcomesBySession(supabase: SupabaseClient, sessionIds: string[]): Promise<Map<string, Array<{ position: number; outcome: SetLogRecord['outcome'] }>> | null> {
  const out = new Map<string, Array<{ position: number; outcome: SetLogRecord['outcome'] }>>()
  if (sessionIds.length === 0) return out
  for (let from = 0; ; from += LOG_PAGE) {
    const { data, error } = await supabase.from('set_logs').select('session_id, position, outcome').in('session_id', sessionIds).order('id').range(from, from + LOG_PAGE - 1)
    if (error) {
      console.error('[session] logs summary failed', error.message)
      return null
    }
    for (const l of (data ?? []) as Array<{ session_id: string; position: number; outcome: SetLogRecord['outcome'] }>) {
      const list = out.get(l.session_id) ?? []
      list.push({ position: l.position, outcome: l.outcome })
      out.set(l.session_id, list)
    }
    if ((data ?? []).length < LOG_PAGE) return out
  }
}

/**
 * The org's sessions (coach) or — when `selfUserId` is given — only that user's rows. Newest
 * first; in-progress rows are simply the newest by construction (one at a time).
 */
export async function listSessions(supabase: SupabaseClient, orgId: string, filters: SessionListFilters, selfUserId: string | null): Promise<SessionSummaryDto[] | null> {
  let query = supabase.from('workout_sessions').select(SESSION_COLUMNS).eq('org_id', orgId)
  // deleted: the person's own deleted sessions (server/session/remove.ts lists them for "Ångra")
  query = filters.deleted ? query.not('deleted_at', 'is', null) : query.is('deleted_at', null)
  const athlete = selfUserId ?? filters.athleteUserId
  if (athlete) query = query.eq('athlete_user_id', athlete)
  if (filters.assignmentId) query = query.eq('assignment_id', filters.assignmentId)
  if (filters.status) query = query.eq('status', filters.status)
  if (filters.from) query = query.gte('started_at', filters.from)
  if (filters.to) query = query.lte('started_at', filters.to)
  const offset = filters.offset ?? 0
  // the id settles sessions that start at the same moment (two imported on one day), so pages never overlap
  const { data, error } = await query.order('started_at', { ascending: false }).order('id').range(offset, offset + filters.limit - 1)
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

/** One session with snapshot, logs, athlete name, and its post + media (social 2026-11-26). */
export async function readSession(supabase: SupabaseClient, orgId: string, sessionId: string): Promise<SessionDto | null> {
  const row = await readSessionRow(supabase, orgId, sessionId)
  if (!row) return null
  const logs = await readLogs(supabase, sessionId)
  if (!logs) return null
  const names = await displayNames(supabase, [row.athlete_user_id])
  const [previous, coverUrl, social] = await Promise.all([
    row.status === 'in_progress' ? readPrevious(supabase, orgId, row) : Promise.resolve({}),
    workoutCoverUrl(supabase, orgId, row.workout_id),
    readSessionSocial(supabase, [row.id]),
  ])
  const own = social.get(row.id)
  return toSessionDto(row, { displayName: names.get(row.athlete_user_id) ?? '', logs, workoutCoverUrl: coverUrl, previous, post: own?.post ?? null, media: own?.media ?? [] })
}

/** How far back "last time" looks: the athlete's latest completed sessions before this one. */
const PREVIOUS_SESSIONS = 30
/** A ceiling on the paged read: 30 sessions × 300 sets is far beyond any real history. */
const PREVIOUS_MAX_PAGES = 10

interface PreviousLogRow {
  session_id: string
  exercise_id: string
  position: number
  reps: number | null
  weight_kg: number | string | null
  time_s: number | null
  distance_m: number | null
  calories: number | null
}

/**
 * "Förra gången" — per exercise of the session's snapshot, the sets (not skipped) of the latest
 * completed session that logged it before this one started. Bounded reads: the athlete's last
 * PREVIOUS_SESSIONS completed sessions, then their logs of these exercises — in pages, on a stable
 * order (one unpaged read was cut at 1000 rows, which dropped the exercises late in the workout
 * and could leave half a session's sets). The session a correction replaces is not "last time".
 * An exercise in several rows today that was in as many rows then also gets `by_row`: the first
 * row the sets of the first one, and so on. A DB error answers nothing (a quiet line, not a gate).
 */
export async function readPrevious(supabase: SupabaseClient, orgId: string, row: Pick<SessionRowRecord, 'prescription_snapshot' | 'row_swaps' | 'athlete_user_id' | 'started_at' | 'corrects_session_id'>): Promise<Record<string, PreviousSets>> {
  const today = sessionSnapshot(row).rows
  const exerciseIds = [...new Set(today.map((r) => r.exercise_id))]
  if (exerciseIds.length === 0) return {}
  let sessionsQuery = supabase
    .from('workout_sessions')
    .select('id, completed_at')
    .eq('org_id', orgId)
    .eq('athlete_user_id', row.athlete_user_id)
    .eq('status', 'completed')
    .is('deleted_at', null)
    .lt('completed_at', row.started_at)
  if (row.corrects_session_id) sessionsQuery = sessionsQuery.neq('id', row.corrects_session_id)
  const { data: sessions, error: sErr } = await sessionsQuery.order('completed_at', { ascending: false }).limit(PREVIOUS_SESSIONS)
  if (sErr || !sessions || sessions.length === 0) {
    if (sErr) console.error('[session] previous sessions read failed', sErr.message)
    return {}
  }
  const completedAt = new Map((sessions as Array<{ id: string; completed_at: string }>).map((s) => [s.id, s.completed_at]))
  const logs: PreviousLogRow[] = []
  for (let page = 0; page < PREVIOUS_MAX_PAGES; page++) {
    // (session_id, position, set_number) is UNIQUE on set_logs → a stable order to page on, and a session's sets stay in order
    const { data, error } = await supabase
      .from('set_logs')
      .select('session_id, exercise_id, position, set_number, reps, weight_kg, time_s, distance_m, calories')
      .in('session_id', [...completedAt.keys()])
      .in('exercise_id', exerciseIds)
      .neq('outcome', 'skipped')
      .order('session_id')
      .order('position')
      .order('set_number')
      .range(page * LOG_PAGE, (page + 1) * LOG_PAGE - 1)
    if (error || !data) {
      if (error) console.error('[session] previous logs read failed', error.message)
      return {}
    }
    logs.push(...(data as unknown as PreviousLogRow[]))
    if (data.length < LOG_PAGE) break
  }
  const out: Record<string, PreviousSets> = {}
  const positions = new Map<string, number[]>() // per exercise, the row each of its sets was in
  for (const l of logs) {
    const date = completedAt.get(l.session_id)
    if (!date) continue
    const cur = out[l.exercise_id]
    if (cur && cur.session_id !== l.session_id && cur.date >= date) continue // an older session than the one already kept
    const same = cur && cur.session_id === l.session_id
    const entry = same ? cur : (out[l.exercise_id] = { session_id: l.session_id, date, sets: [] })
    positions.set(l.exercise_id, [...(same ? positions.get(l.exercise_id)! : []), l.position])
    entry.sets.push({ reps: l.reps ?? null, weight_kg: l.weight_kg === null ? null : Number(l.weight_kg), time_s: l.time_s ?? null, distance_m: l.distance_m ?? null, calories: l.calories ?? null })
  }
  for (const [exerciseId, entry] of Object.entries(out)) {
    const at = positions.get(exerciseId)!
    const then = [...new Set(at)] // in row order: the logs were read by position
    const now = today.filter((r) => r.exercise_id === exerciseId)
    if (now.length > 1 && now.length === then.length) entry.by_row = Object.fromEntries(now.map((r, i) => [String(r.position), entry.sets.filter((_, n) => at[n] === then[i])]))
  }
  return out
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
