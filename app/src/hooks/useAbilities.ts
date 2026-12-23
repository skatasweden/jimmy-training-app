import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import type { Range } from './useSessions'
import type { ZoneLevel } from './useWorkouts'

/** Mirrors server/ability/metrics.ts — the metrics a person has ONE value of, with the range the server accepts. */
export const PERSON_METRICS = ['max_hr_bpm', 'ftp_w', 'threshold_pace_s_per_km', 'vo2max', 'body_weight_kg'] as const
export type PersonMetric = (typeof PERSON_METRICS)[number]
export const METRIC_RANGE: Record<PersonMetric | 'one_rm_kg', { min: number; max: number }> = {
  max_hr_bpm: { min: 80, max: 240 },
  ftp_w: { min: 30, max: 700 },
  threshold_pace_s_per_km: { min: 120, max: 900 },
  vo2max: { min: 10, max: 100 },
  body_weight_kg: { min: 20, max: 300 },
  one_rm_kg: { min: 1, max: 1000 },
}

/** Mirrors server/ability/formulas.ts. */
export const ONE_RM_FORMULAS = ['epley', 'brzycki', 'lombardi', 'oconner'] as const
export type OneRmFormula = (typeof ONE_RM_FORMULAS)[number]
/** A set estimates a max only up to this many reps. */
export const ONE_RM_REPS_MAX = 12

export type AbilitySource = 'entered' | 'from_set'

/** Mirrors server/ability/read.ts. */
export interface MetricValue {
  value: number
  source: AbilitySource
  measured_on: string | null
  note: string | null
  updated_at: string
}

export interface ExerciseAbility {
  exercise: { id: string; name: string }
  /** What the person (or their AI) said the max is; `basis` = the set the server worked it out from. */
  entered: { one_rm_kg: number; source: AbilitySource; basis: { weight_kg: number; reps: number; formula: OneRmFormula } | null; measured_on: string | null; note: string | null; updated_at: string } | null
  /** What the logs of the last 90 days say (Epley), the set it came from and the other formulas on that set. */
  estimated: { one_rm_kg: number; formula: 'epley'; from: { weight_kg: number; reps: number; session_id: string; date: string }; alternatives: Record<Exclude<OneRmFormula, 'epley'>, number> } | null
  /** entered ?? estimated — a number to show, not one in use. */
  effective_one_rm_kg: number
  /** The max a "% of 1RM" is taken of: the entered one, null until the person has saved one. */
  in_use_one_rm_kg: number | null
  /** The logs point at more than the entered max, or at a first one. */
  suggestion: { one_rm_kg: number; reason: 'logged_more' | 'no_max_yet' } | null
}

export interface ZoneRow {
  zone: number
  level: ZoneLevel
  bpm: Range | null
  watts: Range | null
  /** Seconds per km; `min` is the fastest end. */
  pace_s_per_km: Range | null
  rpe: Range
  /** Which ranges the person set by hand (the rest are worked out from the abilities). */
  own: Record<ZoneMeasure, boolean>
}

export type ZoneMeasure = 'bpm' | 'watts' | 'pace_s_per_km'
/** The bounds the server takes for an own range (server/ability/zones.ts ZONE_MEASURE_BOUNDS). */
export const ZONE_MEASURE_RANGE: Record<ZoneMeasure, Range> = { bpm: { min: 30, max: 250 }, watts: { min: 1, max: 2000 }, pace_s_per_km: { min: 60, max: 1200 } }
/** One zone's change: a measure → its own range, null = back to the worked-out one; left out = unchanged. */
export type OwnZoneInput = Partial<Record<ZoneMeasure, Range | null>>

/** THE abilities shape (GET /api/abilities/:orgId and every write's answer). */
export interface Abilities {
  metrics: Record<PersonMetric, MetricValue | null>
  exercises: ExerciseAbility[]
  zones: ZoneRow[]
}

export type ExerciseMaxInput = { one_rm_kg: number } | { from_set: { weight_kg: number; reps: number; formula?: OneRmFormula } }

/** What the signed-in person can do, in their own space. */
export function useAbilities(orgId: string | undefined) {
  return useQuery({
    queryKey: qk.abilities(orgId ?? ''),
    queryFn: () => apiJson<Abilities>(`/api/abilities/${orgId}`),
    enabled: !!orgId,
  })
}

/**
 * Every write answers the fresh abilities, so the page never refetches. Workout answers carry the
 * reader's own numbers (the coach script's guides), so the cached workouts are stale after a write;
 * a session in progress is not — it froze the abilities it started with.
 */
function useAbilityWrite<P>(orgId: string, request: (p: P) => Promise<Abilities>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSuccess: (abilities) => {
      qc.setQueryData(qk.abilities(orgId), abilities)
      void qc.invalidateQueries({ queryKey: qk.workoutsRoot(orgId) })
      // the catalog carries the same values (max heart rate, FTP …) and the questions compare with the max
      void qc.invalidateQueries({ queryKey: qk.abilityCatalog(orgId) })
      void qc.invalidateQueries({ queryKey: ['org', orgId, 'abilities', 'questions'] })
    },
  })
}

/**
 * Set one metric (`value` a number, with the day it was measured — `localDay()` for "today") or
 * clear it (`value` null). The day is required so every in-app save dates the history right.
 */
export function useSetMetric(orgId: string) {
  return useAbilityWrite(orgId, (p: { metric: PersonMetric; value: null } | { metric: PersonMetric; value: number; measuredOn: string }) =>
    p.value === null
      ? apiJson<Abilities>(`/api/abilities/${orgId}/metrics/${p.metric}`, { method: 'DELETE' })
      : apiJson<Abilities>(`/api/abilities/${orgId}/metrics/${p.metric}`, { method: 'PUT', body: JSON.stringify({ value: p.value, measured_on: p.measuredOn }) }))
}

/** Set the max of one exercise — the max itself, or a heavy set the server turns into one — with the day it was measured. */
export function useSetExerciseMax(orgId: string) {
  return useAbilityWrite(orgId, (p: { exerciseId: string; input: ExerciseMaxInput; measuredOn: string }) =>
    apiJson<Abilities>(`/api/abilities/${orgId}/exercises/${p.exerciseId}`, { method: 'PUT', body: JSON.stringify({ ...p.input, measured_on: p.measuredOn }) }))
}

/** Set own ranges for one zone (`input` per measure: a range, or null = the worked-out one). */
export function useSetOwnZone(orgId: string) {
  return useAbilityWrite(orgId, (p: { zone: number; input: OwnZoneInput }) =>
    apiJson<Abilities>(`/api/abilities/${orgId}/zones/${p.zone}`, { method: 'PUT', body: JSON.stringify(p.input) }))
}

/** Put one zone back to the ranges worked out from the abilities. */
export function useResetOwnZone(orgId: string) {
  return useAbilityWrite(orgId, (zone: number) => apiJson<Abilities>(`/api/abilities/${orgId}/zones/${zone}`, { method: 'DELETE' }))
}

/** Remove the entered max of one exercise (an estimate from the logs is only suggested, never used by itself). */
export function useDeleteExerciseMax(orgId: string) {
  return useAbilityWrite(orgId, (exerciseId: string) => apiJson<Abilities>(`/api/abilities/${orgId}/exercises/${exerciseId}`, { method: 'DELETE' }))
}
