import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import type { ProgramSummary } from './usePrograms'
import type { WorkoutSummary } from './useWorkouts'

/** Mirrors server/favorites/read.ts FavoriteDto. */
export interface FavoriteItem {
  workout_id: string
  created_at: string
  workout: WorkoutSummary
}

/** My favourite workouts inside the org (live workouts only, by name). */
export function useMyFavorites(orgId: string | undefined) {
  return useQuery({
    queryKey: qk.favorites(orgId ?? ''),
    queryFn: () => apiJson<FavoriteItem[]>(`/api/favorites/${orgId}/mine`),
    enabled: !!orgId,
  })
}

/** ★ on / off — idempotent PUT / DELETE keyed on the workout. */
export function useToggleFavorite(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { workoutId: string; on: boolean }) =>
      apiJson<{ workout_id: string; favorite: boolean }>(`/api/favorites/${orgId}/${p.workoutId}`, { method: p.on ? 'PUT' : 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.favorites(orgId) })
    },
  })
}

/**
 * Mirrors server/favorites/programs.ts: a saved program, one of your own (`own`) or a public one.
 * `program` holds more than this (its maker, its rating); a list needs only these.
 */
export interface FavoriteProgram {
  program_id: string
  created_at: string
  own: boolean
  program: Pick<ProgramSummary, 'id' | 'name' | 'description' | 'translations' | 'category' | 'schedule_mode' | 'length_weeks' | 'day_count' | 'cover_url'>
}

const favoriteProgramsKey = (orgId: string) => [...qk.org(orgId), 'favorites', 'programs'] as const

/** My favourite programs (saved for later, not followed). */
export function useFavoritePrograms(orgId: string | undefined) {
  return useQuery({
    queryKey: favoriteProgramsKey(orgId ?? ''),
    queryFn: () => apiJson<FavoriteProgram[]>(`/api/favorites/${orgId}/programs`),
    enabled: !!orgId,
  })
}

/** ★ on / off for a program — idempotent, like the workouts'. */
export function useToggleFavoriteProgram(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { programId: string; on: boolean }) =>
      apiJson<{ program_id: string; favorite: boolean }>(`/api/favorites/${orgId}/programs/${p.programId}`, { method: p.on ? 'PUT' : 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: favoriteProgramsKey(orgId) })
    },
  })
}
