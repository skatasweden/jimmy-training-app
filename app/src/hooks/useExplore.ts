import type { Translations } from '@/lib/content-name'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import type { Prescription, WorkoutBlocks } from '@/hooks/useWorkouts'
import type { ScheduleMode } from '@/hooks/usePrograms'
import { localToday, type PausedAssignment } from '@/hooks/useAssignments'

/** Mirrors server/explore/shared.ts — the allow-list DTOs of published content (spec 2026-08-28 §2.2–2.3). */
export interface ExploreCreator {
  org_id: string
  /** The person behind a personal space (their profile); null for an old shared organization. */
  user_id: string | null
  name: string
  avatar_url: string | null
}
/** Calculated on read from the reviews (server/review/engine.ts). */
export interface RatingSummary { average: number | null; count: number }
export interface ExploreProgramSummary {
  id: string
  name: string
  description: string | null
  /** The name/description in other languages — `name` is the original (Swedish). Optional: older cached rows lack it. */
  translations?: Translations
  category: string | null
  schedule_mode: ScheduleMode
  length_weeks: number | null
  day_count: number
  cover_url: string | null
  creator: ExploreCreator
  rating: RatingSummary
}
export interface ExploreExercise {
  /** Optional: older cached rows lack it. */
  id?: string
  name: string
  translations?: Translations
  description: string | null
  video_url: string | null
  media: { image_url: string | null; video_url: string | null }
}
export interface ExploreRow { position: number; superset_group: string | null; prescription: Prescription; exercise: ExploreExercise }
export interface ExploreWorkout { name: string; translations?: Translations; est_duration_min: number | null; cover_url: string | null; rows: ExploreRow[]; blocks?: WorkoutBlocks }
export interface ExploreDay {
  sequence_index: number | null
  week_number: number | null
  weekday: number | null
  slot: number
  label: string | null
  translations?: Translations
  notes: string | null
  is_optional: boolean
  workout: ExploreWorkout | null
}
export interface ExploreProgram extends ExploreProgramSummary { days: ExploreDay[] }
/** One of YOUR programs in full (any visibility): `rating` is the public program's — yours, or the one your copy came from. */
export interface OwnProgramContent extends ExploreProgram { visibility: 'private' | 'public'; source_program_id: string | null; source_creator: ExploreCreator | null }

export type ExploreScope = 'all' | 'friends'
export type ExploreSort = 'recent' | 'rating'
export interface ExploreFilters { q?: string; category?: string; creator?: string; scope?: ExploreScope; sort?: ExploreSort }

function toSearch(filters: ExploreFilters): string {
  const p = new URLSearchParams()
  if (filters.q?.trim()) p.set('q', filters.q.trim())
  if (filters.category) p.set('category', filters.category)
  if (filters.creator) p.set('creator', filters.creator)
  if (filters.scope && filters.scope !== 'all') p.set('scope', filters.scope)
  if (filters.sort && filters.sort !== 'recent') p.set('sort', filters.sort)
  const s = p.toString()
  return s ? `?${s}` : ''
}

export function useExplorePrograms(filters: ExploreFilters = {}) {
  const key = {
    q: filters.q?.trim() || undefined, category: filters.category || undefined, creator: filters.creator || undefined,
    scope: filters.scope && filters.scope !== 'all' ? filters.scope : undefined, sort: filters.sort && filters.sort !== 'recent' ? filters.sort : undefined,
  }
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

export interface FollowResponse { org_id: string; program_id: string; assignment_id: string; paused_assignments?: PausedAssignment[] }

/** Follow = deep copy into MY personal space + self-assign (spec §2.4). Invalidates the personal org's assignment tree, its programs (the new copy is how a page knows that you follow the original) + the org list (the space may have been created just now). */
export function useFollowProgram() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (programId: string) => apiJson<FollowResponse>(`/api/explore/programs/${programId}/follow?date=${localToday()}`, { method: 'POST' }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk.orgs() })
      // pending until both are here, so that "Följ" turns into "Följer" and never stands there again in between
      return Promise.all([qc.invalidateQueries({ queryKey: qk.assignmentsRoot(r.org_id) }), qc.invalidateQueries({ queryKey: qk.programs(r.org_id) })])
    },
  })
}

export interface ExploreCategory { name: string; count: number }

/** The categories in use among public programs, most used first — the filter's choices. */
export function useExploreCategories() {
  return useQuery({ queryKey: qk.exploreCategories(), queryFn: () => apiJson<ExploreCategory[]>('/api/explore/categories'), staleTime: 60_000 })
}

/** Everything in one of your own programs (days → workouts → exercises), read-only. */
export function useOwnProgramContent(orgId: string | undefined, programId: string | undefined) {
  return useQuery({
    queryKey: qk.programContent(orgId ?? '', programId ?? ''),
    queryFn: () => apiJson<OwnProgramContent>(`/api/programs/${orgId}/${programId}/content`),
    enabled: !!orgId && !!programId,
    retry: false,
  })
}

/** Mirrors server/review/engine.ts. */
export const REVIEW_LIMITS = { bodyMax: 1000 } as const
export interface Review {
  id: string
  rating: number
  body: string | null
  created_at: string
  updated_at: string
  author: { id: string; display_name: string; avatar_url: string | null }
}
export interface ProgramReviews {
  rating: RatingSummary
  mine: Review | null
  can_review: boolean
  reason: 'own_program' | 'not_followed' | null
  items: Review[]
  has_more: boolean
}

/** The reviews of a public program: summary, your own, whether you may write one, the newest. */
export function useProgramReviews(programId: string | null | undefined) {
  return useQuery({
    queryKey: qk.programReviews(programId ?? ''),
    queryFn: () => apiJson<ProgramReviews>(`/api/explore/programs/${programId}/reviews`),
    enabled: !!programId,
    retry: false,
  })
}

/** Write / change / remove your review. Refreshes the reviews and every public program list (they carry the rating). */
export function useSaveReview(programId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { rating: number; body: string | null }) =>
      apiJson<{ review: Review; rating: RatingSummary }>(`/api/explore/programs/${programId}/reviews/mine`, { method: 'PUT', body: JSON.stringify(input) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['explore'] }) },
  })
}

export function useRemoveReview(programId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => apiJson<{ removed: boolean; rating: RatingSummary }>(`/api/explore/programs/${programId}/reviews/mine`, { method: 'DELETE' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['explore'] }) },
  })
}
