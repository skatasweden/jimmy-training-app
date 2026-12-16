/**
 * Read side of the ONE shared exercise list (spec 2026-11-22 §4.4): every live exercise has
 * `org_id NULL`. Everybody signed in reads the same list — there are no per-space exercises.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { EXERCISE_COLUMNS, toExerciseDto, type ExerciseDto, type ExerciseRow } from './shared.js'
import { EQUIPMENT, LOAD_TYPES, MOVEMENT_PATTERNS } from './validate.js'
import { nameIn } from '../lib/translations.js'

export const LIST_LIMIT = 500
const Q_MAX = 80

export interface ExerciseFilters {
  q?: string
  movement_pattern?: string
  load_type?: string
  equipment?: string
  /**
   * true = only exercises with a video (an uploaded clip or an external link); false = only those
   * WITHOUT one, in the order they should be filmed: VIDEO_PRIORITY first, then by how many
   * workout rows use the exercise, then by name. Anything else = no filter.
   */
  has_video?: boolean
}

/**
 * The exercises to film first when they lack a video (owner's requirements 2026-12-16 §8: "Börja
 * med planka och armhävningar") — slugs, so a rename does not lose the order.
 */
export const VIDEO_PRIORITY: readonly string[] = ['planka', 'armhavningar']

/** "true" / "false" from a query string → the has_video filter; anything else → undefined. */
export function parseHasVideo(raw: string | undefined): boolean | undefined {
  if (raw === 'true') return true
  if (raw === 'false') return false
  return undefined
}

export function hasVideo(ex: Pick<ExerciseDto, 'media' | 'video_url'>): boolean {
  return !!ex.media.video || !!ex.video_url
}

/** Escapes the PostgREST pattern characters in a user search string (ilike). */
function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (ch) => `\\${ch}`).replace(/[,()]/g, ' ')
}

/** null on a DB error (route answers 500). Unknown filter values return an empty list, never an error. */
export async function listExercises(supabase: SupabaseClient, filters: ExerciseFilters): Promise<ExerciseDto[] | null> {
  let query = supabase.from('exercises').select(EXERCISE_COLUMNS).is('org_id', null).is('deleted_at', null)

  const q = (filters.q ?? '').trim().slice(0, Q_MAX)
  if (q) {
    // exercises_search = every name in every language + the slug, lowercased (generated column).
    query = query.ilike('exercises_search', `%${likeEscape(q.toLowerCase())}%`)
  }
  if (filters.movement_pattern) {
    if (!(MOVEMENT_PATTERNS as readonly string[]).includes(filters.movement_pattern)) return []
    query = query.eq('movement_pattern', filters.movement_pattern)
  }
  if (filters.load_type) {
    if (!(LOAD_TYPES as readonly string[]).includes(filters.load_type)) return []
    query = query.eq('load_type', filters.load_type)
  }
  if (filters.equipment) {
    if (!(EQUIPMENT as readonly string[]).includes(filters.equipment)) return []
    query = query.contains('equipment', [filters.equipment])
  }

  const { data, error } = await query.order('name').limit(LIST_LIMIT)
  if (error) {
    console.error('[exercise] list failed', error.message)
    return null
  }
  const list = ((data ?? []) as unknown as ExerciseRow[]).map(toExerciseDto)
  if (filters.has_video === true) return list.filter(hasVideo)
  if (filters.has_video === false) return orderToFilm(supabase, list.filter((ex) => !hasVideo(ex)))
  return list
}

/** Exercises without a video, most needed first: VIDEO_PRIORITY, then most workout rows, then name. */
async function orderToFilm(supabase: SupabaseClient, list: ExerciseDto[]): Promise<ExerciseDto[] | null> {
  const uses = new Map<string, number>()
  if (list.length > 0) {
    const { data, error } = await supabase.from('workout_exercises').select('exercise_id').in('exercise_id', list.map((ex) => ex.id))
    if (error) {
      console.error('[exercise] usage count failed', error.message)
      return null
    }
    for (const row of (data ?? []) as Array<{ exercise_id: string }>) uses.set(row.exercise_id, (uses.get(row.exercise_id) ?? 0) + 1)
  }
  const rank = (ex: ExerciseDto) => {
    const i = VIDEO_PRIORITY.indexOf(ex.slug)
    return i === -1 ? VIDEO_PRIORITY.length : i
  }
  return [...list].sort((a, b) => rank(a) - rank(b) || (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0) || a.name.localeCompare(b.name, 'sv'))
}

/**
 * The short form of an exercise for a reader that only needs to pick one (an AI building a
 * workout): 200 of these fit in one MCP answer where 200 full exercises do not.
 */
export interface ExerciseCompact {
  id: string
  /** In the requested language when the exercise has it, else English, else the Swedish original. */
  name: string
  movement_pattern: ExerciseDto['movement_pattern']
  load_type: ExerciseDto['load_type']
  equipment: ExerciseDto['equipment']
}

export function toExerciseCompact(ex: ExerciseDto, lang?: string): ExerciseCompact {
  const name = lang ? nameIn(ex.name, ex.translations, lang.trim().toLowerCase()) : ex.name
  return { id: ex.id, name, movement_pattern: ex.movement_pattern, load_type: ex.load_type, equipment: ex.equipment }
}

/** The live shared row, or null (missing / soft-deleted are indistinguishable). */
export async function readExerciseRow(supabase: SupabaseClient, exerciseId: string): Promise<ExerciseRow | null> {
  const { data, error } = await supabase
    .from('exercises')
    .select(EXERCISE_COLUMNS)
    .eq('id', exerciseId)
    .is('org_id', null)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) {
    console.error('[exercise] read failed', error.message)
    return null
  }
  return (data as unknown as ExerciseRow | null) ?? null
}

export async function readExercise(supabase: SupabaseClient, exerciseId: string): Promise<ExerciseDto | null> {
  const row = await readExerciseRow(supabase, exerciseId)
  return row ? toExerciseDto(row) : null
}
