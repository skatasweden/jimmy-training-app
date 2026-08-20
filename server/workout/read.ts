/**
 * Read side: one workout with its ordered rows (org-filtered → uniform 404) and the summary list.
 * Every query carries `org_id = :orgId` AND `deleted_at IS NULL` — the route has already bound the
 * id with requireBoundObject (G3); the filter here is the second lock.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { signCovers } from '../media/cover.js'
import {
  toWorkoutDto, toWorkoutSummaryDto, WORKOUT_SUMMARY_SELECT, WORKOUT_WITH_ROWS_SELECT,
  type WorkoutDto, type WorkoutExerciseRecord, type WorkoutRowRecord, type WorkoutSummaryDto,
} from './shared.js'

export const LIST_LIMIT = 500
const Q_MAX = 80

export interface WorkoutFilters {
  q?: string
  tag?: string
}

function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (ch) => `\\${ch}`).replace(/[,()]/g, ' ')
}

/** null on a DB error (route answers 500). */
export async function listWorkouts(supabase: SupabaseClient, orgId: string, filters: WorkoutFilters): Promise<WorkoutSummaryDto[] | null> {
  let query = supabase.from('workouts').select(WORKOUT_SUMMARY_SELECT).eq('org_id', orgId).is('deleted_at', null)
  const q = (filters.q ?? '').trim().slice(0, Q_MAX)
  if (q) {
    const pattern = `%${likeEscape(q)}%`
    query = query.or(`name.ilike.${pattern},slug.ilike.${pattern}`)
  }
  const tag = (filters.tag ?? '').trim().slice(0, 40)
  if (tag) query = query.contains('tags', [tag])
  const { data, error } = await query.order('name').limit(LIST_LIMIT)
  if (error) {
    console.error('[workout] list failed', error.message)
    return null
  }
  const rows = (data ?? []) as unknown as Array<WorkoutRowRecord & { rows: Array<{ count: number }> }>
  const urls = await signCovers(supabase, rows.map((r) => r.cover))
  return rows.map((r) => toWorkoutSummaryDto(r, urls))
}

/** The live workout inside `orgId` with rows, or null (missing / foreign / soft-deleted are indistinguishable). */
export async function readWorkout(supabase: SupabaseClient, orgId: string, workoutId: string): Promise<WorkoutDto | null> {
  const { data, error } = await supabase
    .from('workouts')
    .select(WORKOUT_WITH_ROWS_SELECT)
    .eq('id', workoutId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .order('position', { referencedTable: 'workout_exercises', ascending: true })
    .maybeSingle()
  if (error) {
    console.error('[workout] read failed', error.message)
    return null
  }
  if (!data) return null
  const row = data as unknown as WorkoutRowRecord & { rows: WorkoutExerciseRecord[] }
  return toWorkoutDto(row, await signCovers(supabase, [row.cover]))
}
