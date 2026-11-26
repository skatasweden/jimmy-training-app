/**
 * What a person's training adds up to (spec 2026-11-26 social §5.5) — calculated on read from the
 * logs, never stored. Shared by the post cards (one session) and the profile (all sessions).
 *
 *   sessionTotals   per session: how long it took, the sets done (not skipped), the kilos lifted
 *                   (reps × kg of every set done).
 *   trainingTotals  per person: completed sessions, the last 30 days, total time, total kilos.
 *
 * Time of a CORRECTED session: a correction is opened (and so "started") long after the workout
 * was done; its time is the one of the session it replaced, followed back to the first one.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

const PAGE = 1000
const IN_CHUNK = 200
const CHAIN_MAX = 10
const DAY_MS = 24 * 60 * 60 * 1000

export interface SessionTimes {
  id: string
  started_at: string
  completed_at: string | null
  corrects_session_id: string | null
}

export interface SessionTotals {
  /** Seconds from start to finish (of the original session for a correction); null when unknown. */
  duration_s: number | null
  /** Sets done — every logged set that was not skipped. */
  sets: number
  /** Σ reps × kg of the sets done, rounded to whole kilos. */
  kg_lifted: number
}

/** Seconds between two ISO times; null when either is missing or the order is wrong. Pure. */
export function secondsBetween(from: string | null, to: string | null): number | null {
  if (!from || !to) return null
  const s = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000)
  return Number.isFinite(s) && s >= 0 ? s : null
}

/**
 * The times that count for each session: its own, or — for a correction — those of the first
 * session of its chain (soft-deleted ones included: the original is soft-deleted by the
 * correction). Answers id → { started_at, completed_at }. null on a DB error.
 */
export async function effectiveTimes(supabase: SupabaseClient, sessions: SessionTimes[]): Promise<Map<string, { started_at: string; completed_at: string | null }> | null> {
  const byId = new Map<string, SessionTimes>(sessions.map((s) => [s.id, s]))
  let missing = [...new Set(sessions.flatMap((s) => (s.corrects_session_id && !byId.has(s.corrects_session_id) ? [s.corrects_session_id] : [])))]
  for (let round = 0; missing.length > 0 && round < CHAIN_MAX; round++) {
    const found: SessionTimes[] = []
    for (let i = 0; i < missing.length; i += IN_CHUNK) {
      const { data, error } = await supabase.from('workout_sessions').select('id, started_at, completed_at, corrects_session_id').in('id', missing.slice(i, i + IN_CHUNK))
      if (error) {
        console.error('[social] session chain read failed', error.message)
        return null
      }
      found.push(...((data ?? []) as SessionTimes[]))
    }
    for (const s of found) byId.set(s.id, s)
    missing = [...new Set(found.flatMap((s) => (s.corrects_session_id && !byId.has(s.corrects_session_id) ? [s.corrects_session_id] : [])))]
  }
  const out = new Map<string, { started_at: string; completed_at: string | null }>()
  for (const s of sessions) {
    let root = s
    for (let i = 0; i < CHAIN_MAX && root.corrects_session_id && byId.has(root.corrects_session_id); i++) root = byId.get(root.corrects_session_id)!
    out.set(s.id, root === s ? { started_at: s.started_at, completed_at: s.completed_at } : { started_at: root.started_at, completed_at: root.completed_at })
  }
  return out
}

interface LogRow {
  session_id: string
  outcome: string
  reps: number | null
  weight_kg: number | string | null
}

/** Adds one logged set to a running total. Pure. */
function addLog(t: { sets: number; kg: number }, l: Pick<LogRow, 'outcome' | 'reps' | 'weight_kg'>): void {
  if (l.outcome === 'skipped') return
  t.sets += 1
  const kg = Number(l.weight_kg ?? 0)
  if (l.reps && Number.isFinite(kg) && kg > 0) t.kg += l.reps * kg
}

/** Sets and kilos of these sessions from their logs, read in pages. null on a DB error. */
async function logTotals(supabase: SupabaseClient, sessionIds: string[]): Promise<Map<string, { sets: number; kg: number }> | null> {
  const out = new Map<string, { sets: number; kg: number }>(sessionIds.map((id) => [id, { sets: 0, kg: 0 }]))
  for (let i = 0; i < sessionIds.length; i += IN_CHUNK) {
    const chunk = sessionIds.slice(i, i + IN_CHUNK)
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.from('set_logs').select('session_id, outcome, reps, weight_kg').in('session_id', chunk).order('id').range(from, from + PAGE - 1)
      if (error) {
        console.error('[social] log totals read failed', error.message)
        return null
      }
      const rows = (data ?? []) as LogRow[]
      for (const r of rows) addLog(out.get(r.session_id)!, r)
      if (rows.length < PAGE) break
    }
  }
  return out
}

/** Time, sets and kilos of each session. null on a DB error. */
export async function sessionTotals(supabase: SupabaseClient, sessions: SessionTimes[]): Promise<Map<string, SessionTotals> | null> {
  if (sessions.length === 0) return new Map()
  const [times, logs] = await Promise.all([effectiveTimes(supabase, sessions), logTotals(supabase, sessions.map((s) => s.id))])
  if (!times || !logs) return null
  return new Map(sessions.map((s) => {
    const t = times.get(s.id)
    const l = logs.get(s.id) ?? { sets: 0, kg: 0 }
    return [s.id, { duration_s: secondsBetween(t?.started_at ?? null, t?.completed_at ?? null), sets: l.sets, kg_lifted: Math.round(l.kg) }]
  }))
}

export interface TrainingTotals {
  sessions_completed: number
  sessions_last_30_days: number
  /** Σ time of every completed session (seconds). */
  total_time_s: number
  /** Σ kilos lifted over every completed session. */
  total_kg: number
}

/** Everything a person has completed (live sessions only), added up. null on a DB error. */
export async function trainingTotals(supabase: SupabaseClient, userId: string, now: Date = new Date()): Promise<TrainingTotals | null> {
  const sessions: SessionTimes[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('workout_sessions')
      .select('id, started_at, completed_at, corrects_session_id')
      .eq('athlete_user_id', userId)
      .eq('status', 'completed')
      .is('deleted_at', null)
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) {
      console.error('[social] training totals read failed', error.message)
      return null
    }
    const rows = (data ?? []) as SessionTimes[]
    sessions.push(...rows)
    if (rows.length < PAGE) break
  }
  const since = now.getTime() - 30 * DAY_MS
  const [times, kg] = await Promise.all([effectiveTimes(supabase, sessions), liftedKg(supabase, userId)])
  if (!times || kg === null) return null
  let totalTime = 0
  for (const s of sessions) {
    const t = times.get(s.id)
    totalTime += secondsBetween(t?.started_at ?? null, t?.completed_at ?? null) ?? 0
  }
  return {
    sessions_completed: sessions.length,
    sessions_last_30_days: sessions.filter((s) => s.completed_at && new Date(s.completed_at).getTime() >= since).length,
    total_time_s: totalTime,
    total_kg: kg,
  }
}

/** Σ reps × kg of every set done in the person's live completed sessions. null on a DB error. */
async function liftedKg(supabase: SupabaseClient, userId: string): Promise<number | null> {
  const total = { sets: 0, kg: 0 }
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('set_logs')
      .select('outcome, reps, weight_kg, workout_sessions!inner(athlete_user_id)')
      .eq('workout_sessions.athlete_user_id', userId)
      .eq('workout_sessions.status', 'completed')
      .is('workout_sessions.deleted_at', null)
      .neq('outcome', 'skipped')
      .gt('weight_kg', 0)
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) {
      console.error('[social] lifted kg read failed', error.message)
      return null
    }
    const rows = (data ?? []) as unknown as LogRow[]
    for (const r of rows) addLog(total, r)
    if (rows.length < PAGE) break
  }
  return Math.round(total.kg)
}
