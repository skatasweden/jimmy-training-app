import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import type { LoadType, MovementPattern } from './useExercises'

/** Mirrors server/workout/prescription.ts — the load kinds and the typed prescription. */
export const LOAD_KINDS = ['kg', 'percent_rm', 'percent_top_set', 'rpe', 'rir', 'bodyweight', 'percent_max_hr', 'free'] as const
export type LoadKind = (typeof LOAD_KINDS)[number]

export interface Load {
  kind: LoadKind
  value?: number
  rm_reps?: number
  text?: string
}

export interface SetTarget {
  reps?: number
  reps_range?: { min: number; max: number }
  time_s?: number
  distance_m?: number
  load: Load
  rpe?: number
  rir?: number
  rest_s?: number
}

export interface Prescription {
  sets: SetTarget[]
  rest_s?: number
  tempo?: string
  notes?: string
}

/** Server caps (server/workout/prescription.ts PRESCRIPTION_LIMITS + validate.ts) — the UI refuses early with the same numbers. */
export const WORKOUT_LIMITS = {
  setsMax: 50,
  rowsMax: 60,
  repsMax: 999,
  timeSMax: 36_000,
  distanceMMax: 1_000_000,
  restSMax: 1_800,
  kgMax: 1_000,
  percentMax: 200,
  rmRepsMax: 20,
  rirMax: 10,
  notesMax: 1_000,
  tempoMax: 12,
  nameMax: 120,
  descriptionMax: 4000,
  durationMax: 600,
} as const

export interface WorkoutRow {
  id: string
  position: number
  exercise_id: string
  superset_group: string | null
  prescription: Prescription
  exercise: { id: string; name: string; load_type: LoadType; movement_pattern: MovementPattern; deleted: boolean } | null
}

export interface Workout {
  id: string
  org_id: string
  slug: string
  name: string
  description: string | null
  est_duration_min: number | null
  tags: string[]
  rows: WorkoutRow[]
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface WorkoutSummary {
  id: string
  org_id: string
  slug: string
  name: string
  description: string | null
  est_duration_min: number | null
  tags: string[]
  exercise_count: number
  created_by: string | null
  created_at: string
  updated_at: string
}

/** The client-writable meta (server WRITABLE_FIELDS). */
export interface WorkoutInput {
  name: string
  description?: string | null
  est_duration_min?: number | null
  tags?: string[]
}
export type WorkoutPatch = Partial<WorkoutInput>

/** One row as the client sends it (server ROW_WRITABLE_FIELDS). Position = array index. */
export interface WorkoutRowInput {
  id?: string
  exercise_id: string
  superset_group?: string | null
  prescription: Prescription
}

export interface WorkoutFilters {
  q?: string
  tag?: string
}

function toSearch(filters: WorkoutFilters): string {
  const p = new URLSearchParams()
  if (filters.q?.trim()) p.set('q', filters.q.trim())
  if (filters.tag?.trim()) p.set('tag', filters.tag.trim())
  const s = p.toString()
  return s ? `?${s}` : ''
}

export function useWorkouts(orgId: string | undefined, filters: WorkoutFilters = {}) {
  const key = { q: filters.q?.trim() || undefined, tag: filters.tag?.trim() || undefined }
  return useQuery({
    queryKey: qk.workouts(orgId ?? '', key),
    queryFn: () => apiJson<WorkoutSummary[]>(`/api/workouts/${orgId}${toSearch(filters)}`),
    enabled: !!orgId,
    placeholderData: (prev) => prev,
  })
}

export function useWorkout(orgId: string | undefined, workoutId: string | undefined) {
  return useQuery({
    queryKey: qk.workout(orgId ?? '', workoutId ?? ''),
    queryFn: () => apiJson<Workout>(`/api/workouts/${orgId}/${workoutId}`),
    enabled: !!orgId && !!workoutId,
    retry: false,
  })
}

export function useCreateWorkout(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: WorkoutInput & { rows?: WorkoutRowInput[] }) => apiJson<Workout>(`/api/workouts/${orgId}`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (w) => {
      qc.setQueryData(qk.workout(orgId, w.id), w)
      void qc.invalidateQueries({ queryKey: qk.workouts(orgId) })
    },
  })
}

export function useUpdateWorkout(orgId: string, workoutId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: WorkoutPatch) => apiJson<Workout>(`/api/workouts/${orgId}/${workoutId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSuccess: (w) => {
      qc.setQueryData(qk.workout(orgId, workoutId), w)
      void qc.invalidateQueries({ queryKey: qk.workouts(orgId) })
    },
  })
}

/** The whole ordered row list in ONE atomic call (server RPC). Ids of existing rows are kept. */
export function useReplaceWorkoutRows(orgId: string, workoutId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (rows: WorkoutRowInput[]) => apiJson<Workout>(`/api/workouts/${orgId}/${workoutId}/rows`, { method: 'PUT', body: JSON.stringify({ rows }) }),
    onSuccess: (w) => {
      qc.setQueryData(qk.workout(orgId, workoutId), w)
      void qc.invalidateQueries({ queryKey: qk.workouts(orgId) })
    },
  })
}

export function useDeleteWorkout(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (workoutId: string) => apiJson<void>(`/api/workouts/${orgId}/${workoutId}`, { method: 'DELETE' }),
    onSuccess: (_v, workoutId) => {
      qc.removeQueries({ queryKey: qk.workout(orgId, workoutId) })
      void qc.invalidateQueries({ queryKey: qk.workouts(orgId) })
    },
  })
}

export function useDuplicateWorkout(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (workoutId: string) => apiJson<Workout>(`/api/workouts/${orgId}/${workoutId}/duplicate`, { method: 'POST' }),
    onSuccess: (w) => {
      qc.setQueryData(qk.workout(orgId, w.id), w)
      void qc.invalidateQueries({ queryKey: qk.workouts(orgId) })
    },
  })
}
