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
  'program_favorites',
  'api_keys',
  'athlete_abilities',
  'athlete_ability_history',
  'athlete_zones',
  'posts',
  'post_media',
  'follows',
  'notifications',
  'post_likes',
  'post_comments',
  'program_reviews',
  'ability_test_results',
  'ability_questions',
  'requirement_profiles',
  'requirement_profile_items',
] as const

// The profile picture as metadata (whether there is one, its type and size) — never its Storage path,
// the same way post_media is exported.
const PROFILE_COLUMNS = 'id, display_name, email, locale, is_active, bio, sharing, avatar_mime:avatar->>mime, avatar_size_bytes:avatar->size_bytes, created_at, updated_at'
const MEMBERSHIP_COLUMNS = 'org_id, role, created_at'
const EVENT_COLUMNS = 'event_type, occurred_at, org_id, details, performed_by_display_name, ip_address, user_agent'
const FAVORITE_COLUMNS = 'org_id, workout_id, created_at'
const PROGRAM_FAVORITE_COLUMNS = 'program_id, created_at'
// Never token_hash: the export lists the key's metadata, not a credential.
const API_KEY_COLUMNS = 'org_id, label, kind, token_prefix, scopes, expires_at, last_used_at, revoked_at, created_at'
// Raw columns only, no workout embed — skip_note is personal data (an athlete's reason for skipping a session).
const PLAN_ITEM_COLUMNS =
  'id, org_id, assignment_id, program_day_id, workout_id, position, scheduled_date, scheduled_date_overridden, is_optional, label, notes, status, skip_note, session_id, source, status_changed_at, created_at, updated_at'
// Abilities are health-adjacent personal data (max heart rate, body weight, VO2max, strength maxes).
const ABILITY_EXPORT_COLUMNS = 'org_id, metric, exercise_id, value, source, basis, measured_on, note, created_at, updated_at'
// Every value an ability has had (2026-11-26) — the same personal data over time.
const OWN_ZONE_EXPORT_COLUMNS = 'org_id, zone, measure, min_value, max_value, created_at, updated_at'
const ABILITY_HISTORY_EXPORT_COLUMNS = 'org_id, metric, exercise_id, value, source, basis, measured_on, note, recorded_at'
// Social (2026-11-26): every post the person wrote — the ones beside their sessions (session_id set)
// and their free posts (session_id null), drafts included — and the images/videos they attached
// (metadata — the files themselves stay in the private bucket; the Storage path is not exported).
const POST_EXPORT_COLUMNS = 'id, session_id, description, published_at, created_at, updated_at'
const MEDIA_EXPORT_COLUMNS = 'id, post_id, exercise_id, kind, object->>mime, object->>size_bytes, position, created_at'
// Follows in both directions (who the person follows and who follows them) and the notifications
// they received — the other person by id and display name.
const FOLLOW_EXPORT_COLUMNS = 'follower_id, followee_id, status, created_at, accepted_at'
const NOTIFICATION_EXPORT_COLUMNS = 'kind, actor_id, post_id, comment_id, created_at, read_at'
// The likes the person gave and the comments they wrote (deleted ones too, with deleted_at).
const LIKE_EXPORT_COLUMNS = 'post_id, created_at'
const COMMENT_EXPORT_COLUMNS = 'id, post_id, body, created_at, deleted_at'
// The reviews the person wrote of public programs (2026-11-27).
const REVIEW_EXPORT_COLUMNS = 'id, program_id, rating, body, created_at, updated_at'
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
  program_favorites: Row[]
  api_keys: Row[]
  abilities: Row[]
  ability_history: Row[]
  /** Own zone ranges set by hand (athlete_zones). */
  own_zones: Row[]
  posts: Row[]
  media: Row[]
  follows: Row[]
  notifications: Row[]
  likes: Row[]
  comments: Row[]
  reviews: Row[]
  /** 1.12.0: test results, the answers to the questions after sessions, own requirement profiles (with their items). */
  test_results: Row[]
  ability_questions: Row[]
  requirement_profiles: Row[]
}

export interface GdprExportCounts {
  memberships_count: number
  events_count: number
  assignments_count: number
  plan_items_count: number
  sessions_count: number
  set_logs_count: number
  favorites_count: number
  program_favorites_count: number
  api_keys_count: number
  abilities_count: number
  ability_history_count: number
  own_zones_count: number
  posts_count: number
  media_count: number
  follows_count: number
  notifications_count: number
  likes_count: number
  comments_count: number
  reviews_count: number
  test_results_count: number
  ability_questions_count: number
  requirement_profiles_count: number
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

/** Resolve `user id → display_name` (the other side of a follow, the actor of a notification). */
async function displayNamesOf(supabase: SupabaseClient, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const unique = [...new Set(ids.filter(Boolean))]
  for (let i = 0; i < unique.length; i += IN_CHUNK) {
    const { data } = await supabase.from('user_profiles').select('id, display_name').in('id', unique.slice(i, i + IN_CHUNK))
    for (const r of (data ?? []) as Array<{ id: string; display_name: string }>) out.set(r.id, r.display_name)
  }
  return out
}

/** null on any DB error (the route answers 500 `export_failed`). */
export async function buildGdprExport(supabase: SupabaseClient, userId: string): Promise<{ body: GdprExport; counts: GdprExportCounts } | null> {
  const [profileRes, membershipsRes, eventsRes, assignmentsRes, sessionsRes, favoritesRes, apiKeysRes, abilitiesRes, abilityHistoryRes, ownZonesRes, postsRes, mediaRes, followsRes, notificationsRes, likesRes, commentsRes, reviewsRes, programFavoritesRes] = await Promise.all([
    supabase.from('user_profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle(),
    supabase.from('organization_memberships').select(MEMBERSHIP_COLUMNS).eq('user_id', userId),
    supabase.from('user_events').select(EVENT_COLUMNS).eq('user_id', userId).order('occurred_at', { ascending: true }),
    supabase.from('program_assignments').select(ASSIGNMENT_COLUMNS).eq('athlete_user_id', userId).order('created_at', { ascending: true }),
    supabase.from('workout_sessions').select(SESSION_COLUMNS).eq('athlete_user_id', userId).order('started_at', { ascending: true }),
    supabase.from('workout_favorites').select(FAVORITE_COLUMNS).eq('athlete_user_id', userId).order('created_at', { ascending: true }),
    supabase.from('api_keys').select(API_KEY_COLUMNS).eq('user_id', userId).order('created_at', { ascending: true }),
    supabase.from('athlete_abilities').select(ABILITY_EXPORT_COLUMNS).eq('user_id', userId).order('created_at', { ascending: true }),
    supabase.from('athlete_ability_history').select(ABILITY_HISTORY_EXPORT_COLUMNS).eq('user_id', userId).order('recorded_at', { ascending: true }),
    supabase.from('athlete_zones').select(OWN_ZONE_EXPORT_COLUMNS).eq('user_id', userId).order('zone', { ascending: true }),
    supabase.from('posts').select(POST_EXPORT_COLUMNS).eq('author_id', userId).order('created_at', { ascending: true }),
    supabase.from('post_media').select(MEDIA_EXPORT_COLUMNS).eq('author_id', userId).order('created_at', { ascending: true }),
    supabase.from('follows').select(FOLLOW_EXPORT_COLUMNS).or(`follower_id.eq.${userId},followee_id.eq.${userId}`).order('created_at', { ascending: true }),
    supabase.from('notifications').select(NOTIFICATION_EXPORT_COLUMNS).eq('recipient_id', userId).order('created_at', { ascending: true }),
    supabase.from('post_likes').select(LIKE_EXPORT_COLUMNS).eq('user_id', userId).order('created_at', { ascending: true }),
    supabase.from('post_comments').select(COMMENT_EXPORT_COLUMNS).eq('author_id', userId).order('created_at', { ascending: true }),
    supabase.from('program_reviews').select(REVIEW_EXPORT_COLUMNS).eq('author_id', userId).order('created_at', { ascending: true }),
    supabase.from('program_favorites').select(PROGRAM_FAVORITE_COLUMNS).eq('user_id', userId).order('created_at', { ascending: true }),
  ])
  const failed = [profileRes, membershipsRes, eventsRes, assignmentsRes, sessionsRes, favoritesRes, apiKeysRes, abilitiesRes, abilityHistoryRes, ownZonesRes, postsRes, mediaRes, followsRes, notificationsRes, likesRes, commentsRes, reviewsRes, programFavoritesRes].find((r) => r.error)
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
  const ownZones = (ownZonesRes.data ?? []) as Row[]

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
    ...ownZones.map((a) => a.org_id as string),
  ])
  const reviews = (reviewsRes.data ?? []) as Row[]
  const programFavorites = (programFavoritesRes.data ?? []) as Row[]
  const programNames = await namesOf(supabase, 'programs', [...assignments, ...reviews, ...programFavorites].map((r) => r.program_id as string))
  const workoutNames = await namesOf(supabase, 'workouts', favorites.map((f) => f.workout_id as string))
  const exerciseNames = await namesOf(supabase, 'exercises', [...abilities, ...abilityHistory].flatMap((a) => (a.exercise_id ? [a.exercise_id as string] : [])))
  const orgName = (r: Row) => ({ ...r, org_name: orgNames.get(r.org_id as string) ?? null })
  const follows = (followsRes.data ?? []) as Row[]
  const notifications = (notificationsRes.data ?? []) as Row[]
  const people = await displayNamesOf(supabase, [
    ...follows.flatMap((f) => [f.follower_id as string, f.followee_id as string]),
    ...notifications.map((n) => n.actor_id as string),
  ])

  const [testsRes, questionsRes, profilesRes] = await Promise.all([
    supabase.from('ability_test_results').select('org_id, ability_key, side, value, tested_on, note, created_at, deleted_at').eq('user_id', userId).order('tested_on', { ascending: true }),
    supabase.from('ability_questions').select('org_id, session_id, exercise_id, kind, answer, value, answered_at').eq('user_id', userId).order('answered_at', { ascending: true }),
    supabase.from('requirement_profiles').select('name, description, translations, status, visibility, copied_from, created_at, updated_at, deleted_at, requirement_profile_items(ability_key, exercise_id, per_body_weight, level, target_value, weight, source, source_note, sex, age_min, age_max, status)').eq('owner_user_id', userId).order('created_at', { ascending: true }),
  ])
  const failed2 = [testsRes, questionsRes, profilesRes].find((r) => r.error)
  if (failed2) {
    console.error('[user] gdpr export (abilities 1.12.0) failed', failed2.error?.message)
    return null
  }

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
    program_favorites: programFavorites.map((f) => ({ ...f, program_name: programNames.get(f.program_id as string) ?? null })),
    api_keys: apiKeys.map(orgName),
    abilities: abilities.map((a) => ({ ...orgName(a), exercise_name: a.exercise_id ? exerciseNames.get(a.exercise_id as string) ?? null : null })),
    ability_history: abilityHistory.map((a) => ({ ...orgName(a), exercise_name: a.exercise_id ? exerciseNames.get(a.exercise_id as string) ?? null : null })),
    own_zones: ownZones.map((a) => ({ ...orgName(a) })),
    posts: ((postsRes.data ?? []) as Row[]).map((p) => ({ ...p, kind: p.session_id ? 'session' : 'free' })),
    follows: follows.map((f) => ({
      ...f,
      direction: f.follower_id === userId ? 'you_follow' : 'follows_you',
      other_display_name: people.get((f.follower_id === userId ? f.followee_id : f.follower_id) as string) ?? null,
    })),
    notifications: notifications.map((n) => ({ ...n, actor_display_name: people.get(n.actor_id as string) ?? null })),
    likes: (likesRes.data ?? []) as Row[],
    comments: (commentsRes.data ?? []) as Row[],
    reviews: reviews.map((r) => ({ ...r, program_name: programNames.get(r.program_id as string) ?? null })),
    test_results: (testsRes.data ?? []) as Row[],
    ability_questions: (questionsRes.data ?? []) as Row[],
    requirement_profiles: (profilesRes.data ?? []) as Row[],
    media: ((mediaRes.data ?? []) as Row[]).map(({ mime, size_bytes, ...rest }) => ({ ...rest, mime, size_bytes: size_bytes === null || size_bytes === undefined ? null : Number(size_bytes) })),
  }
  const counts: GdprExportCounts = {
    memberships_count: memberships.length,
    events_count: body.events.length,
    assignments_count: assignments.length,
    plan_items_count: planItems.length,
    sessions_count: sessions.length,
    set_logs_count: logs.length,
    favorites_count: favorites.length,
    program_favorites_count: programFavorites.length,
    api_keys_count: apiKeys.length,
    abilities_count: abilities.length,
    ability_history_count: abilityHistory.length,
    own_zones_count: ownZones.length,
    posts_count: body.posts.length,
    media_count: body.media.length,
    follows_count: body.follows.length,
    notifications_count: body.notifications.length,
    likes_count: body.likes.length,
    comments_count: body.comments.length,
    reviews_count: body.reviews.length,
    test_results_count: body.test_results.length,
    ability_questions_count: body.ability_questions.length,
    requirement_profiles_count: body.requirement_profiles.length,
  }
  return { body, counts }
}
