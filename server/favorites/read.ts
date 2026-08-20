/**
 * Read side: the caller's favourites inside an org with the workout summary embedded. Live
 * workouts only (a soft-deleted pass keeps its rows but leaves the list — spec D3). Self by
 * construction: `athlete_user_id = userId`; the route has already checked membership (G2).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { signCovers } from '../media/cover.js'
import { toWorkoutSummaryDto, WORKOUT_SUMMARY_SELECT, type WorkoutRowRecord, type WorkoutSummaryDto } from '../workout/shared.js'

export const FAVORITES_LIMIT = 500

export interface FavoriteDto {
  workout_id: string
  created_at: string
  workout: WorkoutSummaryDto
}

type WorkoutSummaryRecord = WorkoutRowRecord & { rows: Array<{ count: number }> }
type FavoriteRecord = { workout_id: string; created_at: string; workout: WorkoutSummaryRecord | WorkoutSummaryRecord[] | null }

/** null on a DB error (route answers 500). Ordered by workout name like the catalog (listWorkouts). */
export async function listMyFavorites(supabase: SupabaseClient, orgId: string, userId: string): Promise<FavoriteDto[] | null> {
  const { data, error } = await supabase
    .from('workout_favorites')
    .select(`workout_id, created_at, workout:workouts!inner(${WORKOUT_SUMMARY_SELECT})`)
    .eq('org_id', orgId)
    .eq('athlete_user_id', userId)
    .is('workout.deleted_at', null)
    .limit(FAVORITES_LIMIT)
  if (error) {
    console.error('[favorites] list failed', error.message)
    return null
  }
  const records = (data ?? []) as unknown as FavoriteRecord[]
  const embed = (r: FavoriteRecord) => (Array.isArray(r.workout) ? r.workout[0] : r.workout) ?? null
  const urls = await signCovers(supabase, records.map((r) => embed(r)?.cover))
  const rows = records.flatMap((r) => {
    const w = embed(r)
    return w ? [{ workout_id: r.workout_id, created_at: r.created_at, workout: toWorkoutSummaryDto(w, urls) }] : []
  })
  rows.sort((a, b) => a.workout.name.localeCompare(b.workout.name, 'sv'))
  return rows
}
