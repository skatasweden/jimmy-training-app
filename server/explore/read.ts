/**
 * The public-read engine (spec 2026-08-28 §2.3) — the ONLY place published content is read
 * without membership. Fail-closed closure rule: starting from a live `visibility='public'`
 * program in a LIVE org, it may read exactly the rows reachable from it (days → workouts →
 * workout_exercises → exercises), each re-checked to belong to the program's org and to be live;
 * anything that fails a check is DROPPED, never widened. It mints signed URLs for exactly those
 * objects and never lists buckets, never reads assignments/sessions/members/favorites.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { signCovers } from '../media/cover.js'
import { EXERCISE_MEDIA_BUCKET } from '../exercise/media.js'
import { signObjectUrls, type MediaObject } from '../media/engine.js'
import { coverUrlOf } from '../workout/shared.js'
import type { ExerciseMedia } from '../exercise/shared.js'
import { readBlocks } from '../workout/blocks.js'
import type { Prescription } from '../workout/prescription.js'
import type { ScheduleMode } from '../program/validate.js'
import { likeEscape } from '../program/read.js'
import { personSummaries } from '../social/people.js'
import { ratingSummaries, type RatingSummaryDto } from '../review/engine.js'
import { cleanTranslations } from '../lib/translations.js'
import {
  EXPLORE_LIMIT_DEFAULT, EXPLORE_LIMIT_MAX, EXPLORE_RATING_SORT_WINDOW,
  type ExploreCategoryDto, type ExploreCreator, type ExploreDayDto, type ExploreProgramDto, type ExploreProgramSummaryDto,
  type OwnProgramContentDto,
} from './shared.js'

const Q_MAX = 80
const CATEGORY_MAX = 40
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface OrgEmbed { id: string; name: string; is_personal: boolean; created_by: string | null; deleted_at: string | null }
interface ExerciseEmbed { id: string; org_id: string | null; name: string; description: string | null; translations?: unknown; video_url: string | null; media: ExerciseMedia; deleted_at: string | null }
interface RowEmbed { id: string; position: number; exercise_id: string; superset_group: string | null; prescription: Prescription; exercise: ExerciseEmbed | ExerciseEmbed[] | null }
interface WorkoutEmbed { id: string; org_id: string; name: string; translations?: unknown; est_duration_min: number | null; cover: MediaObject | null; blocks?: unknown; deleted_at: string | null; rows: RowEmbed[] }
interface DayEmbed {
  id: string; workout_id: string | null; sequence_index: number | null; week_number: number | null
  weekday: number | null; slot: number; label: string | null; notes: string | null; is_optional: boolean; translations?: unknown
  workout: WorkoutEmbed | WorkoutEmbed[] | null
}
interface ProgramEmbed {
  id: string; org_id: string; name: string; description: string | null; translations?: unknown; category: string | null
  schedule_mode: ScheduleMode; length_weeks: number | null; cover: MediaObject | null
  org: OrgEmbed | OrgEmbed[] | null
}

function one<T>(v: T | T[] | null | undefined): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null)
}

/**
 * Who made it: a personal space → its owner (display name, user id, picture — ONE profiles query
 * and at most one Storage call); an old shared organization → its name, no person.
 */
async function creators(supabase: SupabaseClient, orgs: OrgEmbed[]): Promise<Map<string, ExploreCreator>> {
  const out = new Map<string, ExploreCreator>()
  const owners = [...new Set(orgs.filter((o) => o.is_personal && o.created_by).map((o) => o.created_by as string))]
  const people = owners.length > 0 ? (await personSummaries(supabase, owners)) ?? new Map() : new Map()
  for (const o of orgs) {
    const person = o.is_personal && o.created_by ? people.get(o.created_by) : undefined
    out.set(o.id, person
      ? { org_id: o.id, user_id: person.id, name: person.display_name || o.name, avatar_url: person.avatar_url }
      : { org_id: o.id, user_id: o.is_personal ? o.created_by : null, name: o.name, avatar_url: null })
  }
  return out
}

const NO_RATING: RatingSummaryDto = { average: null, count: 0 }

type ListRecord = ProgramEmbed & { days: Array<{ count: number }> }

/** THE program card: who made it, its cover and its rating. */
async function toSummaries(supabase: SupabaseClient, rows: ListRecord[], ratings: Map<string, RatingSummaryDto>): Promise<ExploreProgramSummaryDto[]> {
  const [who, urls] = await Promise.all([
    creators(supabase, rows.map((r) => one(r.org)!)),
    signCovers(supabase, rows.map((r) => r.cover)),
  ])
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    translations: cleanTranslations(r.translations),
    category: r.category ?? null,
    schedule_mode: r.schedule_mode,
    length_weeks: r.length_weeks ?? null,
    day_count: r.days?.[0]?.count ?? 0,
    cover_url: coverUrlOf(r.cover, urls),
    creator: who.get(r.org_id) ?? { org_id: r.org_id, user_id: null, name: one(r.org)!.name, avatar_url: null },
    rating: ratings.get(r.id) ?? { ...NO_RATING },
  }))
}

const LIST_SELECT =
  'id, org_id, name, description, translations, category, schedule_mode, length_weeks, cover, updated_at, ' +
  'days:program_days(count), org:organizations!inner(id, name, is_personal, created_by, deleted_at)'

export const EXPLORE_SCOPES = ['all', 'friends'] as const
export type ExploreScope = (typeof EXPLORE_SCOPES)[number]
export const EXPLORE_SORTS = ['recent', 'rating'] as const
export type ExploreSort = (typeof EXPLORE_SORTS)[number]

export interface ExploreFilters {
  q?: string
  category?: string
  creator?: string
  /** all (default) | friends — only the programs of people who accepted you as a follower. */
  scope?: string
  /** recent (default, last changed first) | rating (best average first, unrated last). */
  sort?: string
  limit?: string
  offset?: string
}

export type ExploreListResult =
  | { ok: true; programs: ExploreProgramSummaryDto[] }
  | { ok: false; status: 400 | 500; error: string }

/** The spaces of the people `viewerId` follows (accepted). null on a DB error. */
async function friendSpaces(supabase: SupabaseClient, viewerId: string): Promise<string[] | null> {
  const { data: follows, error } = await supabase.from('follows').select('followee_id').eq('follower_id', viewerId).eq('status', 'accepted')
  if (error) {
    console.error('[explore] follows read failed', error.message)
    return null
  }
  const people = (follows ?? []).map((f) => f.followee_id as string)
  if (people.length === 0) return []
  const { data: orgs, error: orgErr } = await supabase
    .from('organizations').select('id').eq('is_personal', true).in('created_by', people).is('deleted_at', null)
  if (orgErr) {
    console.error('[explore] friend spaces read failed', orgErr.message)
    return null
  }
  return (orgs ?? []).map((o) => o.id as string)
}

/**
 * Everybody's public programs, filtered and sorted, each with who made it and its rating. An
 * unknown creator shape matches nothing; limits clamp. `scope=friends` needs a person (`viewerId`).
 * Sorting by rating reads at most EXPLORE_RATING_SORT_WINDOW programs (the newest), sorts them on
 * the average (then the count, then the newest) and pages through that — plenty for this app.
 */
export async function listExplorePrograms(supabase: SupabaseClient, filters: ExploreFilters, viewerId: string | null = null): Promise<ExploreListResult> {
  const scope = (filters.scope ?? 'all').trim() || 'all'
  if (!(EXPLORE_SCOPES as readonly string[]).includes(scope)) return { ok: false, status: 400, error: 'invalid_scope' }
  const sort = (filters.sort ?? 'recent').trim() || 'recent'
  if (!(EXPLORE_SORTS as readonly string[]).includes(sort)) return { ok: false, status: 400, error: 'invalid_sort' }

  let query = supabase
    .from('programs')
    .select(LIST_SELECT)
    .eq('visibility', 'public')
    .is('deleted_at', null)
    .is('org.deleted_at', null)
  const q = (filters.q ?? '').trim().slice(0, Q_MAX)
  if (q) query = query.ilike('name', `%${likeEscape(q)}%`)
  // Case-insensitive exact match: "skidor" finds "Skidor" (the category is free text).
  const category = (filters.category ?? '').trim().slice(0, CATEGORY_MAX)
  if (category) query = query.ilike('category', likeEscape(category))
  const creator = (filters.creator ?? '').trim()
  if (creator) {
    if (!UUID_RE.test(creator)) return { ok: true, programs: [] }
    query = query.eq('org_id', creator)
  }
  if (scope === 'friends') {
    if (!viewerId) return { ok: true, programs: [] }
    const spaces = await friendSpaces(supabase, viewerId)
    if (!spaces) return { ok: false, status: 500, error: 'list_failed' }
    if (spaces.length === 0) return { ok: true, programs: [] }
    query = query.in('org_id', spaces)
  }
  const limit = Math.min(Math.max(Number(filters.limit) || EXPLORE_LIMIT_DEFAULT, 1), EXPLORE_LIMIT_MAX)
  const offset = Math.max(Number(filters.offset) || 0, 0)
  const ordered = query.order('updated_at', { ascending: false }).order('id', { ascending: false })
  const { data, error } = sort === 'rating'
    ? await ordered.limit(EXPLORE_RATING_SORT_WINDOW)
    : await ordered.range(offset, offset + limit - 1)
  if (error) {
    console.error('[explore] list failed', error.message)
    return { ok: false, status: 500, error: 'list_failed' }
  }
  const rows = (data ?? []) as unknown as ListRecord[]
  let live = rows.filter((r) => !!one(r.org) && one(r.org)!.deleted_at === null)
  const ratings = await ratingSummaries(supabase, live.map((r) => r.id))
  if (!ratings) return { ok: false, status: 500, error: 'list_failed' }
  if (sort === 'rating') {
    const at = new Map(live.map((r, i) => [r.id, i]))
    live = [...live].sort((a, b) => {
      const ra = ratings.get(a.id) ?? NO_RATING
      const rb = ratings.get(b.id) ?? NO_RATING
      return (rb.average ?? -1) - (ra.average ?? -1) || rb.count - ra.count || at.get(a.id)! - at.get(b.id)!
    }).slice(offset, offset + limit)
  }
  return { ok: true, programs: await toSummaries(supabase, live, ratings) }
}

/**
 * The programs among `ids` that a person in the space `orgId` may see: public ones, and that
 * space's own whatever their visibility. Everything else (private, deleted, unknown) is left out.
 * The read behind favourite programs (server/favorites/programs.ts). null on a DB error.
 */
export async function readVisiblePrograms(supabase: SupabaseClient, ids: string[], orgId: string): Promise<ExploreProgramSummaryDto[] | null> {
  if (ids.length === 0) return []
  const { data, error } = await supabase
    .from('programs')
    .select(LIST_SELECT)
    .in('id', ids)
    .or(`visibility.eq.public,org_id.eq.${orgId}`)
    .is('deleted_at', null)
    .is('org.deleted_at', null)
  if (error) {
    console.error('[explore] programs by id failed', error.message)
    return null
  }
  const rows = (data ?? []) as unknown as ListRecord[]
  const ratings = await ratingSummaries(supabase, rows.map((r) => r.id))
  return ratings && toSummaries(supabase, rows, ratings)
}

/**
 * The categories in use among the public programs, for the filter: grouped without regard to case
 * or surrounding spaces, shown in the spelling most programs use, most used first. null on a DB error.
 */
export async function listExploreCategories(supabase: SupabaseClient): Promise<ExploreCategoryDto[] | null> {
  const { data, error } = await supabase
    .from('programs')
    .select('category, org:organizations!inner(deleted_at)')
    .eq('visibility', 'public')
    .is('deleted_at', null)
    .is('org.deleted_at', null)
    .not('category', 'is', null)
    .limit(EXPLORE_RATING_SORT_WINDOW)
  if (error) {
    console.error('[explore] categories read failed', error.message)
    return null
  }
  const groups = new Map<string, { count: number; spellings: Map<string, number> }>()
  for (const r of (data ?? []) as Array<{ category: string | null }>) {
    const name = (r.category ?? '').trim()
    if (!name) continue
    const key = name.toLocaleLowerCase('sv')
    const g = groups.get(key) ?? { count: 0, spellings: new Map<string, number>() }
    g.count += 1
    g.spellings.set(name, (g.spellings.get(name) ?? 0) + 1)
    groups.set(key, g)
  }
  return [...groups.values()]
    .map((g) => ({ name: [...g.spellings.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'sv'))[0]![0], count: g.count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'sv'))
}

const DETAIL_SELECT =
  'id, org_id, name, description, translations, category, schedule_mode, length_weeks, visibility, source_program_id, cover, ' +
  'days:program_days(id, workout_id, sequence_index, week_number, weekday, slot, label, notes, is_optional, translations, ' +
  'workout:workouts(id, org_id, name, translations, est_duration_min, blocks, cover, deleted_at, ' +
  'rows:workout_exercises(id, position, exercise_id, superset_group, prescription, ' +
  'exercise:exercises(id, org_id, name, description, translations, video_url, media, deleted_at)))), ' +
  'org:organizations!inner(id, name, is_personal, created_by, deleted_at)'

/** The full closure of ONE public program, or null (missing / private / soft-deleted / dead org — indistinguishable). */
export async function readExploreProgram(supabase: SupabaseClient, programId: string): Promise<ExploreProgramDto | null> {
  const r = await readClosure(supabase, programId, null)
  if (!r) return null
  const { visibility: _v, source_program_id: _s, source_creator: _c, ...dto } = r
  return dto
}

/**
 * The same closure of ONE program of YOUR space, whatever its visibility — what "Visa innehåll"
 * shows for your own and followed programs (the caller has passed requireMembership for orgId).
 * null when it is missing, deleted or lives in another space.
 */
export async function readOwnProgramContent(supabase: SupabaseClient, orgId: string, programId: string): Promise<OwnProgramContentDto | null> {
  return readClosure(supabase, programId, orgId)
}

/**
 * THE fail-closed closure (spec 2026-08-28 §2.3): `ownOrgId` null = a live PUBLIC program in a
 * live space (the read without membership); a space id = a live program of that space, any
 * visibility. Everything below the program is re-bound to the program's space either way.
 */
async function readClosure(supabase: SupabaseClient, programId: string, ownOrgId: string | null): Promise<OwnProgramContentDto | null> {
  if (!UUID_RE.test(programId)) return null
  let query = supabase
    .from('programs')
    .select(DETAIL_SELECT)
    .eq('id', programId)
    .is('deleted_at', null)
    .is('org.deleted_at', null)
  query = ownOrgId ? query.eq('org_id', ownOrgId) : query.eq('visibility', 'public')
  const { data, error } = await query.maybeSingle()
  if (error) {
    console.error('[explore] read failed', error.message)
    return null
  }
  if (!data) return null
  const row = data as unknown as ProgramEmbed & { days: DayEmbed[]; visibility: 'private' | 'public'; source_program_id: string | null }
  const org = one(row.org)
  if (!org || org.deleted_at !== null) return null

  // Fail-closed closure: drop any day whose workout is dead or foreign; drop any row whose
  // exercise has left the shared list. A rest marker (workout_id null) passes as-is.
  const days = (row.days ?? [])
    .map((d) => ({ ...d, workout: one(d.workout) }))
    .filter((d) => d.workout === null || (d.workout.deleted_at === null && d.workout.org_id === row.org_id))
    .sort((a, b) =>
      (a.sequence_index ?? Number.MAX_SAFE_INTEGER) - (b.sequence_index ?? Number.MAX_SAFE_INTEGER) ||
      (a.week_number ?? 0) - (b.week_number ?? 0) ||
      (a.weekday ?? 0) - (b.weekday ?? 0) ||
      a.slot - b.slot,
    )

  const covers = [row.cover, ...days.map((d) => d.workout?.cover)]
  const mediaPaths: string[] = []
  for (const d of days) {
    for (const r of d.workout?.rows ?? []) {
      const ex = one(r.exercise)
      if (!ex || ex.deleted_at !== null || ex.org_id !== null) continue
      if (ex.media?.image?.path) mediaPaths.push(ex.media.image.path)
      if (ex.media?.video?.path) mediaPaths.push(ex.media.video.path)
    }
  }
  // Your copy: who made the program it came from (while that one is still live), for the header.
  const sourceOrg = ownOrgId && row.source_program_id
    ? await supabase.from('programs').select('org:organizations!inner(id, name, is_personal, created_by, deleted_at)')
      .eq('id', row.source_program_id).is('deleted_at', null).is('org.deleted_at', null).maybeSingle()
      .then((r) => (r.data ? one((r.data as unknown as { org: OrgEmbed | OrgEmbed[] | null }).org) : null))
    : null
  const [coverUrls, mediaUrls, who, ratings] = await Promise.all([
    signCovers(supabase, covers),
    signObjectUrls(supabase, EXERCISE_MEDIA_BUCKET, mediaPaths).then((m) => m ?? new Map<string, string>()),
    creators(supabase, sourceOrg ? [org, sourceOrg] : [org]),
    // your copy carries the rating of the public program it was copied from
    ratingSummaries(supabase, [row.visibility === 'public' ? row.id : row.source_program_id ?? row.id]),
  ])

  const dayDtos: ExploreDayDto[] = days.map((d) => ({
    sequence_index: d.sequence_index ?? null,
    week_number: d.week_number ?? null,
    weekday: d.weekday ?? null,
    slot: d.slot,
    label: d.label ?? null,
    translations: cleanTranslations(d.translations),
    notes: d.notes ?? null,
    is_optional: !!d.is_optional,
    workout: d.workout
      ? {
          name: d.workout.name,
          translations: cleanTranslations(d.workout.translations),
          est_duration_min: d.workout.est_duration_min ?? null,
          cover_url: coverUrlOf(d.workout.cover, coverUrls),
          blocks: readBlocks(d.workout.blocks),
          rows: [...(d.workout.rows ?? [])]
            .sort((a, b) => a.position - b.position)
            .flatMap((r) => {
              const ex = one(r.exercise)
              if (!ex || ex.deleted_at !== null || ex.org_id !== null) return []
              return [{
                position: r.position,
                superset_group: r.superset_group ?? null,
                prescription: r.prescription,
                exercise: {
                  id: ex.id,
                  name: ex.name,
                  translations: cleanTranslations(ex.translations),
                  description: ex.description ?? null,
                  video_url: ex.video_url ?? null,
                  media: {
                    image_url: ex.media?.image?.path ? (mediaUrls.get(ex.media.image.path) ?? null) : null,
                    video_url: ex.media?.video?.path ? (mediaUrls.get(ex.media.video.path) ?? null) : null,
                  },
                },
              }]
            }),
        }
      : null,
  }))

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    translations: cleanTranslations(row.translations),
    category: row.category ?? null,
    schedule_mode: row.schedule_mode,
    length_weeks: row.length_weeks ?? null,
    day_count: dayDtos.length,
    cover_url: coverUrlOf(row.cover, coverUrls),
    creator: who.get(row.org_id) ?? { org_id: row.org_id, user_id: null, name: org.name, avatar_url: null },
    rating: ratings?.get(row.visibility === 'public' ? row.id : row.source_program_id ?? row.id) ?? { ...NO_RATING },
    visibility: row.visibility,
    source_program_id: row.source_program_id ?? null,
    source_creator: sourceOrg ? who.get(sourceOrg.id) ?? null : null,
    days: dayDtos,
  }
}
