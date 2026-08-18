/**
 * Read side of the library: one exercise (org-filtered → uniform 404) and the filtered list.
 * Every query carries `org_id = :orgId` AND `deleted_at IS NULL` — the route has already bound
 * the id with assertBelongsToOrg (G3); the filter here is the second lock, not the first.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { EXERCISE_COLUMNS, toExerciseDto, type ExerciseDto, type ExerciseRow } from './shared.js'
import { EQUIPMENT, LOAD_TYPES, MOVEMENT_PATTERNS } from './validate.js'

export const LIST_LIMIT = 500
const Q_MAX = 80

export interface ExerciseFilters {
  q?: string
  movement_pattern?: string
  load_type?: string
  equipment?: string
}

/** Escapes the PostgREST pattern characters in a user search string (ilike). */
function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (ch) => `\\${ch}`).replace(/[,()]/g, ' ')
}

/** null on a DB error (route answers 500). Unknown filter values return an empty list, never an error. */
export async function listExercises(supabase: SupabaseClient, orgId: string, filters: ExerciseFilters): Promise<ExerciseDto[] | null> {
  let query = supabase.from('exercises').select(EXERCISE_COLUMNS).eq('org_id', orgId).is('deleted_at', null)

  const q = (filters.q ?? '').trim().slice(0, Q_MAX)
  if (q) {
    const pattern = `%${likeEscape(q)}%`
    query = query.or(`name.ilike.${pattern},name_en.ilike.${pattern},slug.ilike.${pattern}`)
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
  return ((data ?? []) as unknown as ExerciseRow[]).map(toExerciseDto)
}

/** The live row inside `orgId`, or null (missing / foreign / soft-deleted are indistinguishable). */
export async function readExerciseRow(supabase: SupabaseClient, orgId: string, exerciseId: string): Promise<ExerciseRow | null> {
  const { data, error } = await supabase
    .from('exercises')
    .select(EXERCISE_COLUMNS)
    .eq('id', exerciseId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) {
    console.error('[exercise] read failed', error.message)
    return null
  }
  return (data as unknown as ExerciseRow | null) ?? null
}

export async function readExercise(supabase: SupabaseClient, orgId: string, exerciseId: string): Promise<ExerciseDto | null> {
  const row = await readExerciseRow(supabase, orgId, exerciseId)
  return row ? toExerciseDto(row) : null
}
