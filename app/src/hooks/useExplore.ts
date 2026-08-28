import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import type { Prescription } from '@/hooks/useWorkouts'
import type { ScheduleMode } from '@/hooks/usePrograms'
import { localToday } from '@/hooks/useAssignments'

/** Mirrors server/explore/shared.ts — the allow-list DTOs of published content (spec 2026-08-28 §2.2–2.3). */
export interface ExploreCreator { org_id: string; name: string }
export interface ExploreProgramSummary {
  id: string
  name: string
  description: string | null
  category: string | null
  schedule_mode: ScheduleMode
  length_weeks: number | null
  day_count: number
  cover_url: string | null
  creator: ExploreCreator
}
export interface ExploreExercise {
  name: string
  description: string | null
  video_url: string | null
  media: { image_url: string | null; video_url: string | null }
}
export interface ExploreRow { position: number; superset_group: string | null; prescription: Prescription; exercise: ExploreExercise }
export interface ExploreWorkout { name: string; est_duration_min: number | null; cover_url: string | null; rows: ExploreRow[] }
export interface ExploreDay {
  sequence_index: number | null
  week_number: number | null
  weekday: number | null
  slot: number
  label: string | null
  notes: string | null
  is_optional: boolean
  workout: ExploreWorkout | null
}
export interface ExploreProgram extends ExploreProgramSummary { days: ExploreDay[] }

export interface ExploreFilters { q?: string; category?: string; creator?: string }

function toSearch(filters: ExploreFilters): string {
  const p = new URLSearchParams()
  if (filters.q?.trim()) p.set('q', filters.q.trim())
  if (filters.category) p.set('category', filters.category)
  if (filters.creator) p.set('creator', filters.creator)
  const s = p.toString()
  return s ? `?${s}` : ''
}

export function useExplorePrograms(filters: ExploreFilters = {}) {
  const key = { q: filters.q?.trim() || undefined, category: filters.category || undefined, creator: filters.creator || undefined }
  return useQuery({
    queryKey: qk.explore(key),
    queryFn: () => apiJson<ExploreProgramSummary[]>(`/api/explore/programs${toSearch(filters)}`),
    placeholderData: (prev) => prev,
  })
}

export function useExploreProgram(programId: string | undefined) {
  return useQuery({
    queryKey: qk.exploreProgram(programId ?? ''),
    queryFn: () => apiJson<ExploreProgram>(`/api/explore/programs/${programId}`),
    enabled: !!programId,
    retry: false,
  })
}

export interface FollowResponse { org_id: string; program_id: string; assignment_id: string }

/** Follow = deep copy into MY personal space + self-assign (spec §2.4). Invalidates the personal org's assignment tree + the org list (the space may have been created just now). */
export function useFollowProgram() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (programId: string) => apiJson<FollowResponse>(`/api/explore/programs/${programId}/follow?date=${localToday()}`, { method: 'POST' }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk.assignmentsRoot(r.org_id) })
      void qc.invalidateQueries({ queryKey: qk.orgs() })
    },
  })
}
