/**
 * The GDPR export (JT-F007): EVERY table that holds the person's own data, in one JSON body.
 * Own rows only — keyed on the caller's user id — with org / program / workout names resolved
 * through allow-listed columns (never `*`). Soft-deleted sessions are included: a superseded
 * session is still the person's record. `EXPORTED_PERSONAL_TABLES` is the inventory a unit test
 * checks against OBJECT_REGISTRY (every athlete-owned kind must be in here).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ASSIGNMENT_COLUMNS } from '../assignment/shared.js'
import { LOG_COLUMNS, SESSION_COLUMNS } from '../session/shared.js'

export const EXPORTED_PERSONAL_TABLES = [
  'user_profiles',
  'organization_memberships',
  'user_events',
  'program_assignments',
  'assignment_plan_items',
  'workout_sessions',
  'set_logs',
  'workout_favorites',
  'api_keys',
  'athlete_abilities',
  'athlete_ability_history',
] as const

const PROFILE_COLUMNS = 'id, display_name, email, locale, is_active, created_at, updated_at'
const MEMBERSHIP_COLUMNS = 'org_id, role, created_at'
const EVENT_COLUMNS = 'event_type, occurred_at, org_id, details, performed_by_display_name, ip_address, user_agent'
const FAVORITE_COLUMNS = 'org_id, workout_id, created_at'
// Never token_hash: the export lists the key's metadata, not a credential.
const API_KEY_COLUMNS = 'org_id, label, token_prefix, scopes, expires_at, last_used_at, revoked_at, created_at'
// Raw columns only, no workout embed — skip_note is personal data (an athlete's reason for skipping a session).
const PLAN_ITEM_COLUMNS =
  'id, org_id, assignment_id, program_day_id, workout_id, position, scheduled_date, scheduled_date_overridden, is_optional, label, notes, status, skip_note, session_id, source, status_changed_at, created_at, updated_at'
// Abilities are health-adjacent personal data (max heart rate, body weight, VO2max, strength maxes).
const ABILITY_EXPORT_COLUMNS = 'org_id, metric, exercise_id, value, source, basis, measured_on, note, created_at, updated_at'
// Every value an ability has had (2026-11-26) — the same personal data over time.
const ABILITY_HISTORY_EXPORT_COLUMNS = 'org_id, metric, exercise_id, value, source, basis, measured_on, note, recorded_at'
const IN_CHUNK = 200

type Row = Record<string, unknown>

export interface GdprExport {
  exported_at: string
  profile: Row | null
  memberships: Row[]
  events: Row[]
  assignments: Row[]
  plan_items: Row[]
  sessions: Row[]
  set_logs: Row[]
  favorites: Row[]
  api_keys: Row[]
  abilities: Row[]
  ability_history: Row[]
}

export interface GdprExportCounts {
  memberships_count: number
  events_count: number
  assignments_count: number
  plan_items_count: number
  sessions_count: number
  set_logs_count: number
  favorites_count: number
  api_keys_count: number
  abilities_count: number
  ability_history_count: number
}

/** Resolve `id → name` for a set of ids through an allow-listed select, chunked for `in()`. */
async function namesOf(supabase: SupabaseClient, table: string, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const unique = [...new Set(ids)]
  for (let i = 0; i < unique.length; i += IN_CHUNK) {
    const { data } = await supabase.from(table).select('id, name').in('id', unique.slice(i, i + IN_CHUNK))
    for (const r of (data ?? []) as Array<{ id: string; name: string }>) out.set(r.id, r.name)
  }
  return out
}

/** null on any DB error (the route answers 500 `export_failed`). */
export async function buildGdprExport(supabase: SupabaseClient, userId: string): Promise<{ body: GdprExport; counts: GdprExportCounts } | null> {
  const [profileRes, membershipsRes, eventsRes, assignmentsRes, sessionsRes, favoritesRes, apiKeysRes, abilitiesRes, abilityHistoryRes] = await Promise.all([
    supabase.from('user_profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle(),
    supabase.from('organization_memberships').select(MEMBERSHIP_COLUMNS).eq('user_id', userId),
    supabase.from('user_events').select(EVENT_COLUMNS).eq('user_id', userId).order('occurred_at', { ascending: true }),
    supabase.from('program_assignments').select(ASSIGNMENT_COLUMNS).eq('athlete_user_id', userId).order('created_at', { ascending: true }),
    supabase.from('workout_sessions').select(SESSION_COLUMNS).eq('athlete_user_id', userId).order('started_at', { ascending: true }),
    supabase.from('workout_favorites').select(FAVORITE_COLUMNS).eq('athlete_user_id', userId).order('created_at', { ascending: true }),
    supabase.from('api_keys').select(API_KEY_COLUMNS).eq('user_id', userId).order('created_at', { ascending: true }),
    supabase.from('athlete_abilities').select(ABILITY_EXPORT_COLUMNS).eq('user_id', userId).order('created_at', { ascending: true }),
    supabase.from('athlete_ability_history').select(ABILITY_HISTORY_EXPORT_COLUMNS).eq('user_id', userId).order('recorded_at', { ascending: true }),
  ])
  const failed = [profileRes, membershipsRes, eventsRes, assignmentsRes, sessionsRes, favoritesRes, apiKeysRes, abilitiesRes, abilityHistoryRes].find((r) => r.error)
  if (failed) {
    console.error('[user] gdpr export failed', failed.error?.message)
    return null
  }
  const memberships = (membershipsRes.data ?? []) as Row[]
  const assignments = (assignmentsRes.data ?? []) as Row[]
  const sessions = (sessionsRes.data ?? []) as Row[]
  const favorites = (favoritesRes.data ?? []) as Row[]
  const apiKeys = (apiKeysRes.data ?? []) as Row[]
  const abilities = (abilitiesRes.data ?? []) as Row[]
  const abilityHistory = (abilityHistoryRes.data ?? []) as Row[]

  // Set logs travel with their session (session_id NOT NULL) — one chunked read over the person's session ids.
  const sessionIds = sessions.map((s) => s.id as string)
  const logs: Row[] = []
  for (let i = 0; i < sessionIds.length; i += IN_CHUNK) {
    const { data, error } = await supabase.from('set_logs').select(LOG_COLUMNS).in('session_id', sessionIds.slice(i, i + IN_CHUNK)).order('logged_at', { ascending: true })
    if (error) {
      console.error('[user] gdpr export logs failed', error.message)
      return null
    }
    logs.push(...((data ?? []) as Row[]))
  }

  // Plan queue items travel with the athlete's own assignments (no athlete_user_id column on the
  // table itself) — one chunked read over the person's assignment ids, every status included.
  const assignmentIds = assignments.map((a) => a.id as string)
  const planItems: Row[] = []
  for (let i = 0; i < assignmentIds.length; i += IN_CHUNK) {
    const { data, error } = await supabase
      .from('assignment_plan_items')
      .select(PLAN_ITEM_COLUMNS)
      .in('assignment_id', assignmentIds.slice(i, i + IN_CHUNK))
      .order('position', { ascending: true })
    if (error) {
      console.error('[user] gdpr export plan items failed', error.message)
      return null
    }
    planItems.push(...((data ?? []) as Row[]))
  }

  const orgNames = await namesOf(supabase, 'organizations', [
    ...memberships.map((m) => m.org_id as string),
    ...assignments.map((a) => a.org_id as string),
    ...planItems.map((p) => p.org_id as string),
    ...sessions.map((s) => s.org_id as string),
    ...favorites.map((f) => f.org_id as string),
    ...apiKeys.map((k) => k.org_id as string),
    ...abilities.map((a) => a.org_id as string),
    ...abilityHistory.map((a) => a.org_id as string),
  ])
  const programNames = await namesOf(supabase, 'programs', assignments.map((a) => a.program_id as string))
  const workoutNames = await namesOf(supabase, 'workouts', favorites.map((f) => f.workout_id as string))
  const exerciseNames = await namesOf(supabase, 'exercises', [...abilities, ...abilityHistory].flatMap((a) => (a.exercise_id ? [a.exercise_id as string] : [])))
  const orgName = (r: Row) => ({ ...r, org_name: orgNames.get(r.org_id as string) ?? null })

  const body: GdprExport = {
    exported_at: new Date().toISOString(),
    profile: (profileRes.data as Row | null) ?? null,
    memberships: memberships.map(orgName),
    events: (eventsRes.data ?? []) as Row[],
    assignments: assignments.map((a) => ({ ...orgName(a), program_name: programNames.get(a.program_id as string) ?? null })),
    plan_items: planItems.map(orgName),
    sessions: sessions.map(orgName),
    set_logs: logs,
    favorites: favorites.map((f) => ({ ...orgName(f), workout_name: workoutNames.get(f.workout_id as string) ?? null })),
    api_keys: apiKeys.map(orgName),
    abilities: abilities.map((a) => ({ ...orgName(a), exercise_name: a.exercise_id ? exerciseNames.get(a.exercise_id as string) ?? null : null })),
    ability_history: abilityHistory.map((a) => ({ ...orgName(a), exercise_name: a.exercise_id ? exerciseNames.get(a.exercise_id as string) ?? null : null })),
  }
  const counts: GdprExportCounts = {
    memberships_count: memberships.length,
    events_count: body.events.length,
    assignments_count: assignments.length,
    plan_items_count: planItems.length,
    sessions_count: sessions.length,
    set_logs_count: logs.length,
    favorites_count: favorites.length,
    api_keys_count: apiKeys.length,
    abilities_count: abilities.length,
    ability_history_count: abilityHistory.length,
  }
  return { body, counts }
}
