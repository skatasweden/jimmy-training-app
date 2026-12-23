import { refreshContentNames } from '@/hooks/useContentName'
import { useFocusRefetch } from '@/hooks/useFocusRefetch'
import type { TextTranslations, Translations } from '@/lib/content-name'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { apiJson, authFetch, ApiError } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import type { MediaSummary } from '@/lib/media'
import type { LoadType, MovementPattern } from './useExercises'
import type { CoachScript } from './useSessions'

/** Mirrors server/workout/prescription.ts — the load kinds and the typed prescription. */
export const LOAD_KINDS = ['kg', 'percent_rm', 'percent_top_set', 'rpe', 'rir', 'bodyweight', 'percent_max_hr', 'zone', 'watts', 'percent_ftp', 'free'] as const
export type LoadKind = (typeof LOAD_KINDS)[number]

/** Mirrors server/ability/zones.ts — the five effort zones by their level word; zone N is `ZONE_LEVELS[N - 1]`. */
export const ZONE_LEVELS = ['very_easy', 'easy', 'moderate', 'hard', 'max'] as const
export type ZoneLevel = (typeof ZONE_LEVELS)[number]
/** 2 → `easy`; null outside 1–5. */
export function levelOfZone(zone: number | null | undefined): ZoneLevel | null {
  return typeof zone === 'number' && Number.isInteger(zone) && zone >= 1 && zone <= ZONE_LEVELS.length ? ZONE_LEVELS[zone - 1] : null
}

export interface Load {
  kind: LoadKind
  /** kg, percent, RPE, RIR, watts — or the zone (1–5) of a `zone` load, which always has one. */
  value?: number
  rm_reps?: number
  text?: string
  text_translations?: TextTranslations
}

export interface SetTarget {
  reps?: number
  reps_range?: { min: number; max: number }
  time_s?: number
  distance_m?: number
  calories?: number
  /** As many as possible: alone, inside `time_s`, or — with `reps` — "5 or more". */
  max?: 'reps' | 'calories' | 'distance_m'
  /** The second number of a pair ("60/42,5 kg") — only where the set has a first one. */
  women?: { reps?: number; time_s?: number; distance_m?: number; calories?: number; kg?: number }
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
  notes_translations?: TextTranslations
  /** Inside a block with a format: done once, before the first round or after the last. */
  once?: 'start' | 'end'
}

/** Mirrors server/workout/blocks.ts — how a superset block runs when it is more than sets and rest. */
export const BLOCK_FORMATS = ['for_time', 'amrap', 'emom'] as const
export type BlockFormat = (typeof BLOCK_FORMATS)[number]
export const VERSION_LEVELS = ['elite', 'rx', 'scaled', 'beginner'] as const
export type VersionLevel = (typeof VERSION_LEVELS)[number]
export interface WorkoutBlock {
  format: BlockFormat
  /** for_time: the clock stops here. */
  time_cap_s?: number
  /** amrap: the length of one window. */
  duration_s?: number
  windows?: number
  /** emom: a new start this often. */
  every_s?: number
  /** emom: one exercise per interval, in turn. */
  alternate?: boolean
  rest_s?: number
  effort_percent?: number
  goal?: string
  goal_translations?: TextTranslations
  versions?: Array<{ level: VersionLevel; text: string; text_translations?: TextTranslations }>
}
/** By superset letter. */
export type WorkoutBlocks = Record<string, WorkoutBlock>
export const BLOCK_LIMITS = { clockSMax: 10_800, windowsMax: 20, goalMax: 120 } as const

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
  wattsMax: 2_000,
  percentFtpMax: 300,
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

/** A tag in the reader's language: common ones are in the locale files (workouts:tags.<the Swedish word, lower case>); any other is shown as written. */
export function tagName(tag: string, t: (k: string, o?: Record<string, unknown>) => string): string {
  const key = tag.trim().toLocaleLowerCase('sv')
  if (!key || /[.:]/.test(key)) return tag
  return t(`tags.${key}`, { defaultValue: tag })
}

export interface Workout {
  id: string
  org_id: string
  slug: string
  name: string
  description: string | null
  /** The name/description in other languages — `name` is the original (Swedish). Optional: older cached rows lack it. */
  translations?: Translations
  est_duration_min: number | null
  tags: string[]
  /** Server-owned (uploaded through PUT …/cover); never part of WorkoutInput. */
  cover: MediaSummary | null
  /** Signed URL (1 h) minted by the server at read time — null without a cover. */
  cover_url: string | null
  rows: WorkoutRow[]
  /** The formats of its superset blocks, by letter; `{}` = ordinary sets. Optional: older cached answers lack it. */
  blocks?: WorkoutBlocks
  /** How the training page will run the rows: steps with clocks (each with the reader's own numbers in `guide`), totals, warnings (server/coach/script.ts). */
  coach: CoachScript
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
  /** The name/description in other languages — `name` is the original (Swedish). Optional: older cached rows lack it. */
  translations?: Translations
  est_duration_min: number | null
  tags: string[]
  /** Server-owned (uploaded through PUT …/cover); never part of WorkoutInput. */
  cover: MediaSummary | null
  /** Signed URL (1 h) minted by the server at read time — null without a cover. */
  cover_url: string | null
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
  translations?: Translations
}
export type WorkoutPatch = Partial<WorkoutInput>

/** One row as the client sends it (server ROW_WRITABLE_FIELDS). Position = array index. */
export interface WorkoutRowInput {
  id?: string
  exercise_id: string
  superset_group?: string | null
  prescription: Prescription
}

/** The rows and, when the workout has (or had) any, the formats of its blocks — left out, the server keeps the formats whose letter is still used. */
export interface WorkoutRowsInput { rows: WorkoutRowInput[]; blocks?: WorkoutBlocks }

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

/** `fresh`: ask the server every time the page opens or is shown again, however new the answer is — the editor, which must not build on rows an AI has just replaced. */
export function useWorkout(orgId: string | undefined, workoutId: string | undefined, opts: { fresh?: boolean } = {}) {
  const query = useQuery({
    queryKey: qk.workout(orgId ?? '', workoutId ?? ''),
    queryFn: () => apiJson<Workout>(`/api/workouts/${orgId}/${workoutId}`),
    enabled: !!orgId && !!workoutId,
    retry: false,
    ...(opts.fresh ? { staleTime: 0 } : {}),
  })
  useFocusRefetch(query.refetch, !!opts.fresh && !!orgId && !!workoutId)
  return query
}

export function useCreateWorkout(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: WorkoutInput & { rows?: WorkoutRowInput[] }) => apiJson<Workout>(`/api/workouts/${orgId}`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (w) => {
      refreshContentNames(orgId)
      qc.setQueryData(qk.workout(orgId, w.id), w)
      void qc.invalidateQueries({ queryKey: qk.workouts(orgId) })
    },
  })
}

/**
 * Puts what a write answered in the cache — only the part it wrote (`wrote`). The name and the rows
 * are saved by two calls that can cross, so an answer may be older than the cache for the other
 * half. A read already on its way may be older too: it is asked again.
 */
function storeWrite(qc: QueryClient, orgId: string, answer: Workout, wrote: Partial<Workout>) {
  const queryKey = qk.workout(orgId, answer.id)
  const reading = qc.isFetching({ queryKey, exact: true }) > 0
  qc.setQueryData<Workout>(queryKey, (old) => (old ? { ...old, ...wrote, updated_at: answer.updated_at } : answer))
  if (reading) void qc.invalidateQueries({ queryKey, exact: true })
}

export function useUpdateWorkout(orgId: string, workoutId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: WorkoutPatch) => apiJson<Workout>(`/api/workouts/${orgId}/${workoutId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSuccess: (w) => {
      refreshContentNames(orgId)
      const { rows: _rows, blocks: _blocks, coach: _coach, ...meta } = w
      storeWrite(qc, orgId, w, meta)
      void qc.invalidateQueries({ queryKey: qk.workouts(orgId) })
    },
  })
}

/** The whole ordered row list in ONE atomic call (server RPC). Ids of existing rows are kept. */
export function useReplaceWorkoutRows(orgId: string, workoutId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: WorkoutRowsInput) => apiJson<Workout>(`/api/workouts/${orgId}/${workoutId}/rows`, { method: 'PUT', body: JSON.stringify(input) }),
    onSuccess: (w) => {
      refreshContentNames(orgId)
      storeWrite(qc, orgId, w, { rows: w.rows, blocks: w.blocks, coach: w.coach })
      void qc.invalidateQueries({ queryKey: qk.workouts(orgId) })
    },
  })
}

export function useDeleteWorkout(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (workoutId: string) => apiJson<void>(`/api/workouts/${orgId}/${workoutId}`, { method: 'DELETE' }),
    onSuccess: (_v, workoutId) => {
      refreshContentNames(orgId)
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
      refreshContentNames(orgId)
      qc.setQueryData(qk.workout(orgId, w.id), w)
      void qc.invalidateQueries({ queryKey: qk.workouts(orgId) })
    },
  })
}

/** After a cover upload/removal: the detail is authoritative; every list or embed that shows the workout refetches. */
function afterWorkoutCoverChange(qc: QueryClient, orgId: string, workoutId: string, w: Workout) {
  qc.setQueryData(qk.workout(orgId, workoutId), w)
  void qc.invalidateQueries({ queryKey: qk.workouts(orgId) })
  void qc.invalidateQueries({ queryKey: qk.favorites(orgId) })
  void qc.invalidateQueries({ queryKey: ['org', orgId, 'programs'] }) // day embeds (list + detail)
  void qc.invalidateQueries({ queryKey: qk.assignmentsRoot(orgId) })
}

/**
 * Raw-body upload (PUT bytes) of the ONE cover image. The server ignores the declared Content-Type
 * and sniffs the bytes (G8); we still send the real one so the request is honest.
 */
export function useUploadWorkoutCover(orgId: string, workoutId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (file: Blob) => {
      const res = await authFetch(`/api/workouts/${orgId}/${workoutId}/cover`, {
        method: 'PUT',
        body: file,
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
      })
      const body = (await res.json().catch(() => null)) as unknown
      if (!res.ok) {
        const code = body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string' ? (body as { error: string }).error : 'unknown_error'
        throw new ApiError(res.status, code)
      }
      return body as Workout
    },
    onSuccess: (w) => afterWorkoutCoverChange(qc, orgId, workoutId, w),
  })
}

export function useRemoveWorkoutCover(orgId: string, workoutId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => apiJson<Workout>(`/api/workouts/${orgId}/${workoutId}/cover`, { method: 'DELETE' }),
    onSuccess: (w) => afterWorkoutCoverChange(qc, orgId, workoutId, w),
  })
}
