import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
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
