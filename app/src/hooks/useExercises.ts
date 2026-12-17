import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson, authFetch, ApiError } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import { refreshExerciseNames } from '@/hooks/useExerciseName'

/** Mirrors server/exercise/validate.ts — the closed lists (the DB CHECKs are the third copy). */
export const MOVEMENT_PATTERNS = ['squat', 'hinge', 'push_h', 'push_v', 'pull_h', 'pull_v', 'carry', 'core', 'locomotion', 'other'] as const
export type MovementPattern = (typeof MOVEMENT_PATTERNS)[number]
export const LOAD_TYPES = ['weight', 'bodyweight', 'time', 'distance', 'reps_only'] as const
export type LoadType = (typeof LOAD_TYPES)[number]
export const EQUIPMENT = ['barbell', 'dumbbell', 'kettlebell', 'bodyweight', 'machine', 'cable', 'band', 'sled', 'bike', 'rower', 'ski_erg', 'trx', 'box', 'medicine_ball', 'other'] as const
export type Equipment = (typeof EQUIPMENT)[number]

export { MEDIA_LIMITS, type MediaKind, type MediaSummary } from '@/lib/media'
import type { MediaKind, MediaSummary } from '@/lib/media'

export interface Exercise {
  id: string
  /** Always null: exercises are one shared list, not a space's own (spec 2026-11-22 §4.4). */
  org_id: string | null
  slug: string
  name: string
  /** The English name (= translations.en.name). */
  name_en: string | null
  /** The exercise in other languages; `name` / `description` are the Swedish original. */
  translations: Record<string, { name: string; description?: string }>
  description: string | null
  movement_pattern: MovementPattern
  primary_muscles: string[]
  secondary_muscles: string[]
  equipment: Equipment[]
  load_type: LoadType
  video_url: string | null
  media: { image: MediaSummary | null; video: MediaSummary | null }
  code: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

/** The client-writable fields (server WRITABLE_FIELDS). */
export interface ExerciseInput {
  name: string
  name_en?: string | null
  translations?: Record<string, { name: string; description?: string }>
  description?: string | null
  movement_pattern?: MovementPattern
  load_type?: LoadType
  equipment?: Equipment[]
  primary_muscles?: string[]
  secondary_muscles?: string[]
  video_url?: string | null
}
export type ExercisePatch = Partial<ExerciseInput>

export interface ExerciseFilters {
  q?: string
  movement_pattern?: MovementPattern | ''
  load_type?: LoadType | ''
  equipment?: Equipment | ''
  /** true = only with a video; false = only without one, in the order to film them. */
  has_video?: boolean
}

export interface MediaUrls { image: string | null; video: string | null; expires_in: number }


function toSearch(filters: ExerciseFilters): string {
  const p = new URLSearchParams()
  if (filters.q?.trim()) p.set('q', filters.q.trim())
  if (filters.movement_pattern) p.set('movement_pattern', filters.movement_pattern)
  if (filters.load_type) p.set('load_type', filters.load_type)
  if (filters.equipment) p.set('equipment', filters.equipment)
  if (filters.has_video !== undefined) p.set('has_video', String(filters.has_video))
  const s = p.toString()
  return s ? `?${s}` : ''
}

export function useExercises(orgId: string | undefined, filters: ExerciseFilters = {}) {
  const key = { q: filters.q?.trim() || undefined, movement_pattern: filters.movement_pattern || undefined, load_type: filters.load_type || undefined, equipment: filters.equipment || undefined, has_video: filters.has_video === undefined ? undefined : String(filters.has_video) }
  return useQuery({
    queryKey: qk.exercises(orgId ?? '', key),
    queryFn: () => apiJson<Exercise[]>(`/api/exercises/${orgId}${toSearch(filters)}`),
    enabled: !!orgId,
    placeholderData: (prev) => prev,
  })
}

export function useExercise(orgId: string | undefined, exerciseId: string | undefined) {
  return useQuery({
    queryKey: qk.exercise(orgId ?? '', exerciseId ?? ''),
    queryFn: () => apiJson<Exercise>(`/api/exercises/${orgId}/${exerciseId}`),
    enabled: !!orgId && !!exerciseId,
    retry: false,
  })
}

/** Signed URLs live 1 h server-side; refresh at 50 min so a URL in the DOM never expires mid-view. */
export function useExerciseMediaUrls(orgId: string | undefined, exerciseId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: qk.exerciseMedia(orgId ?? '', exerciseId ?? ''),
    queryFn: () => apiJson<MediaUrls>(`/api/exercises/${orgId}/${exerciseId}/media-urls`),
    enabled: !!orgId && !!exerciseId && enabled,
    staleTime: 50 * 60 * 1000,
    gcTime: 55 * 60 * 1000,
  })
}

/**
 * The image of every exercise, keyed by id — ONE request for the whole gallery (2026-12-17),
 * never one per tile. Signed for an hour; kept for 50 minutes.
 */
export function useExerciseImages(orgId: string | undefined) {
  return useQuery({
    queryKey: qk.exerciseImages(orgId ?? ''),
    queryFn: () => apiJson<{ images: Record<string, string>; expires_in: number }>(`/api/exercises/${orgId}/images`),
    enabled: !!orgId,
    staleTime: 50 * 60 * 1000,
    gcTime: 55 * 60 * 1000,
    select: (d) => d.images,
  })
}

export function useCreateExercise(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: ExerciseInput) => apiJson<Exercise>(`/api/exercises/${orgId}`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (ex) => {
      qc.setQueryData(qk.exercise(orgId, ex.id), ex)
      void qc.invalidateQueries({ queryKey: qk.exercises(orgId) })
      refreshExerciseNames()
    },
  })
}

export function useUpdateExercise(orgId: string, exerciseId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: ExercisePatch) => apiJson<Exercise>(`/api/exercises/${orgId}/${exerciseId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSuccess: (ex) => {
      qc.setQueryData(qk.exercise(orgId, exerciseId), ex)
      void qc.invalidateQueries({ queryKey: qk.exercises(orgId) })
      refreshExerciseNames()
    },
  })
}

export function useDeleteExercise(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (exerciseId: string) => apiJson<void>(`/api/exercises/${orgId}/${exerciseId}`, { method: 'DELETE' }),
    onSuccess: (_v, exerciseId) => {
      qc.removeQueries({ queryKey: qk.exercise(orgId, exerciseId) })
      void qc.invalidateQueries({ queryKey: qk.exercises(orgId) })
    },
  })
}

/**
 * Raw-body upload (PUT bytes). The server ignores the declared Content-Type and sniffs the bytes;
 * we still send the real one so the request is honest. On success the media summary + signed URLs
 * are refreshed together.
 */
export function useUploadExerciseMedia(orgId: string, exerciseId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ kind, file }: { kind: MediaKind; file: Blob }) => {
      const res = await authFetch(`/api/exercises/${orgId}/${exerciseId}/media/${kind}`, {
        method: 'PUT',
        body: file,
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
      })
      const body = (await res.json().catch(() => null)) as unknown
      if (!res.ok) {
        const code = body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string' ? (body as { error: string }).error : 'unknown_error'
        throw new ApiError(res.status, code)
      }
      return body as Exercise
    },
    onSuccess: (ex) => {
      qc.setQueryData(qk.exercise(orgId, exerciseId), ex)
      void qc.invalidateQueries({ queryKey: qk.exerciseMedia(orgId, exerciseId) })
      void qc.invalidateQueries({ queryKey: qk.exerciseImages(orgId) })
      void qc.invalidateQueries({ queryKey: qk.exercises(orgId) })
    },
  })
}

export function useRemoveExerciseMedia(orgId: string, exerciseId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (kind: MediaKind) => apiJson<Exercise>(`/api/exercises/${orgId}/${exerciseId}/media/${kind}`, { method: 'DELETE' }),
    onSuccess: (ex) => {
      qc.setQueryData(qk.exercise(orgId, exerciseId), ex)
      void qc.invalidateQueries({ queryKey: qk.exerciseMedia(orgId, exerciseId) })
      void qc.invalidateQueries({ queryKey: qk.exerciseImages(orgId) })
      void qc.invalidateQueries({ queryKey: qk.exercises(orgId) })
    },
  })
}

/** Save the exercise's name (and description) in one language — any account may. */
export function useSetExerciseTranslation(orgId: string, exerciseId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ lang, name, description }: { lang: string; name: string; description?: string | null }) =>
      name.trim()
        ? apiJson<Exercise>(`/api/exercises/${orgId}/${exerciseId}/translations/${lang}`, { method: 'PUT', body: JSON.stringify({ name, description: description ?? undefined }) })
        : apiJson<Exercise>(`/api/exercises/${orgId}/${exerciseId}/translations/${lang}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['org', orgId, 'exercises'] })
      refreshExerciseNames()
    },
  })
}
