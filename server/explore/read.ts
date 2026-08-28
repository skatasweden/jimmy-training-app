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
import type { Prescription } from '../workout/prescription.js'
import type { ScheduleMode } from '../program/validate.js'
import { likeEscape } from '../program/read.js'
import {
  EXPLORE_LIMIT_DEFAULT, EXPLORE_LIMIT_MAX,
  type ExploreDayDto, type ExploreProgramDto, type ExploreProgramSummaryDto,
} from './shared.js'

const Q_MAX = 80
const CATEGORY_MAX = 40
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface OrgEmbed { id: string; name: string; is_personal: boolean; created_by: string | null; deleted_at: string | null }
interface ExerciseEmbed { id: string; org_id: string | null; name: string; description: string | null; video_url: string | null; media: ExerciseMedia; deleted_at: string | null }
interface RowEmbed { id: string; position: number; exercise_id: string; superset_group: string | null; prescription: Prescription; exercise: ExerciseEmbed | ExerciseEmbed[] | null }
interface WorkoutEmbed { id: string; org_id: string; name: string; est_duration_min: number | null; cover: MediaObject | null; deleted_at: string | null; rows: RowEmbed[] }
interface DayEmbed {
  id: string; workout_id: string | null; sequence_index: number | null; week_number: number | null
  weekday: number | null; slot: number; label: string | null; notes: string | null; is_optional: boolean
  workout: WorkoutEmbed | WorkoutEmbed[] | null
}
interface ProgramEmbed {
  id: string; org_id: string; name: string; description: string | null; category: string | null
  schedule_mode: ScheduleMode; length_weeks: number | null; cover: MediaObject | null
  org: OrgEmbed | OrgEmbed[] | null
}

function one<T>(v: T | T[] | null | undefined): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null)
}

/** Creator display names: real org → org name; personal space → the owner's display name. ONE profiles query. */
async function creatorNames(supabase: SupabaseClient, orgs: OrgEmbed[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const personalOwners = [...new Set(orgs.filter((o) => o.is_personal && o.created_by).map((o) => o.created_by as string))]
  const profiles = new Map<string, string>()
  if (personalOwners.length > 0) {
    const { data } = await supabase.from('user_profiles').select('id, display_name').in('id', personalOwners)
    for (const p of data ?? []) profiles.set(p.id as string, p.display_name as string)
  }
  for (const o of orgs) {
    out.set(o.id, o.is_personal ? (profiles.get(o.created_by ?? '') ?? o.name) : o.name)
  }
  return out
}

const LIST_SELECT =
  'id, org_id, name, description, category, schedule_mode, length_weeks, cover, updated_at, ' +
  'days:program_days(count), org:organizations!inner(id, name, is_personal, created_by, deleted_at)'

export interface ExploreFilters {
  q?: string
  category?: string
  creator?: string
  limit?: string
  offset?: string
}

/** null on a DB error (route answers 500). An unknown creator shape matches nothing; limits clamp. */
export async function listExplorePrograms(supabase: SupabaseClient, filters: ExploreFilters): Promise<ExploreProgramSummaryDto[] | null> {
  let query = supabase
    .from('programs')
    .select(LIST_SELECT)
    .eq('visibility', 'public')
    .is('deleted_at', null)
    .is('org.deleted_at', null)
  const q = (filters.q ?? '').trim().slice(0, Q_MAX)
  if (q) query = query.ilike('name', `%${likeEscape(q)}%`)
  const category = (filters.category ?? '').trim().slice(0, CATEGORY_MAX)
  if (category) query = query.eq('category', category)
  const creator = (filters.creator ?? '').trim()
  if (creator) {
    if (!UUID_RE.test(creator)) return []
    query = query.eq('org_id', creator)
  }
  const limit = Math.min(Math.max(Number(filters.limit) || EXPLORE_LIMIT_DEFAULT, 1), EXPLORE_LIMIT_MAX)
  const offset = Math.max(Number(filters.offset) || 0, 0)
  const { data, error } = await query.order('updated_at', { ascending: false }).range(offset, offset + limit - 1)
  if (error) {
    console.error('[explore] list failed', error.message)
    return null
  }
  const rows = (data ?? []) as unknown as Array<ProgramEmbed & { days: Array<{ count: number }> }>
  const live = rows.filter((r) => !!one(r.org) && one(r.org)!.deleted_at === null)
  const names = await creatorNames(supabase, live.map((r) => one(r.org)!))
  const urls = await signCovers(supabase, live.map((r) => r.cover))
  return live.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    category: r.category ?? null,
    schedule_mode: r.schedule_mode,
    length_weeks: r.length_weeks ?? null,
    day_count: r.days?.[0]?.count ?? 0,
    cover_url: coverUrlOf(r.cover, urls),
    creator: { org_id: r.org_id, name: names.get(r.org_id) ?? one(r.org)!.name },
  }))
}

const DETAIL_SELECT =
  'id, org_id, name, description, category, schedule_mode, length_weeks, cover, ' +
  'days:program_days(id, workout_id, sequence_index, week_number, weekday, slot, label, notes, is_optional, ' +
  'workout:workouts(id, org_id, name, est_duration_min, cover, deleted_at, ' +
  'rows:workout_exercises(id, position, exercise_id, superset_group, prescription, ' +
  'exercise:exercises(id, org_id, name, description, video_url, media, deleted_at)))), ' +
  'org:organizations!inner(id, name, is_personal, created_by, deleted_at)'

/** The full closure of ONE public program, or null (missing / private / soft-deleted / dead org — indistinguishable). */
export async function readExploreProgram(supabase: SupabaseClient, programId: string): Promise<ExploreProgramDto | null> {
  if (!UUID_RE.test(programId)) return null
  const { data, error } = await supabase
    .from('programs')
    .select(DETAIL_SELECT)
    .eq('id', programId)
    .eq('visibility', 'public')
    .is('deleted_at', null)
    .is('org.deleted_at', null)
    .maybeSingle()
  if (error) {
    console.error('[explore] read failed', error.message)
    return null
  }
  if (!data) return null
  const row = data as unknown as ProgramEmbed & { days: DayEmbed[] }
  const org = one(row.org)
  if (!org || org.deleted_at !== null) return null

  // Fail-closed closure: drop any day whose workout is dead or foreign; drop any row whose
  // exercise is dead or foreign. A rest marker (workout_id null) passes as-is.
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
      if (!ex || ex.deleted_at !== null || ex.org_id !== row.org_id) continue
      if (ex.media?.image?.path) mediaPaths.push(ex.media.image.path)
      if (ex.media?.video?.path) mediaPaths.push(ex.media.video.path)
    }
  }
  const [coverUrls, mediaUrls, names] = await Promise.all([
    signCovers(supabase, covers),
    signObjectUrls(supabase, EXERCISE_MEDIA_BUCKET, mediaPaths).then((m) => m ?? new Map<string, string>()),
    creatorNames(supabase, [org]),
  ])

  const dayDtos: ExploreDayDto[] = days.map((d) => ({
    sequence_index: d.sequence_index ?? null,
    week_number: d.week_number ?? null,
    weekday: d.weekday ?? null,
    slot: d.slot,
    label: d.label ?? null,
    notes: d.notes ?? null,
    is_optional: !!d.is_optional,
    workout: d.workout
      ? {
          name: d.workout.name,
          est_duration_min: d.workout.est_duration_min ?? null,
          cover_url: coverUrlOf(d.workout.cover, coverUrls),
          rows: [...(d.workout.rows ?? [])]
            .sort((a, b) => a.position - b.position)
            .flatMap((r) => {
              const ex = one(r.exercise)
              if (!ex || ex.deleted_at !== null || ex.org_id !== row.org_id) return []
              return [{
                position: r.position,
                superset_group: r.superset_group ?? null,
                prescription: r.prescription,
                exercise: {
                  name: ex.name,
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
    category: row.category ?? null,
    schedule_mode: row.schedule_mode,
    length_weeks: row.length_weeks ?? null,
    day_count: dayDtos.length,
    cover_url: coverUrlOf(row.cover, coverUrls),
    creator: { org_id: row.org_id, name: names.get(row.org_id) ?? org.name },
    days: dayDtos,
  }
}
