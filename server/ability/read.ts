/**
 * Read side of abilities: the stored rows, the DTO the abilities page and /api/v1 answer
 * (entered values + what the logs say + the person's zone table), and the compact
 * `effectiveAbilities` the coach script and a session snapshot use. Every query carries
 * `org_id = :orgId` AND `user_id = :userId` — abilities are the person's own, in their own space.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { abilityNeeds, needsNothing, type GuideRow } from '../coach/guide.js'
import type { OneRmFormula } from './formulas.js'
import { effectiveOneRm, estimatesFromSets, readLoggedSets, suggestionFor, type OneRmEstimate, type OneRmSuggestion } from './learn.js'
import { LIGHTER_START_FACTOR, lighterStartExercises } from './questions.js'
import { roundToPlate } from '../coach/guide.js'
import { PERSON_METRICS, isPersonMetric, type AbilityMetric, type AbilitySource, type EffectiveAbilities, type PersonMetric } from './metrics.js'
import { zoneTable, type ZoneRow } from './zones.js'
import { readOwnZones } from './zones-own.js'

export const ABILITY_COLUMNS = 'id, org_id, user_id, metric, exercise_id, value, source, basis, measured_on, note, created_at, updated_at'

export interface AbilityRecord {
  id: string
  org_id: string
  user_id: string
  metric: AbilityMetric
  exercise_id: string | null
  value: number | string
  source: AbilitySource
  basis: { weight_kg: number; reps: number; formula: OneRmFormula } | null
  measured_on: string | null
  note: string | null
  created_at: string
  updated_at: string
}

/** One person-level metric as stored. */
export interface MetricValueDto {
  value: number
  source: AbilitySource
  measured_on: string | null
  note: string | null
  updated_at: string
}

/** The entered max of one exercise. */
export interface EnteredMaxDto {
  one_rm_kg: number
  source: AbilitySource
  /** from_set only: the set the server computed the max from. */
  basis: { weight_kg: number; reps: number; formula: OneRmFormula } | null
  measured_on: string | null
  note: string | null
  updated_at: string
}

export interface ExerciseAbilityDto {
  exercise: { id: string; name: string }
  entered: EnteredMaxDto | null
  estimated: OneRmEstimate | null
  /** entered ?? estimated (kept for compatibility, 1.4.0). Since 1.12.0 the kilos are worked out from `in_use_one_rm_kg` only. */
  effective_one_rm_kg: number
  /** The approved max the kilos of percent-based sets are worked out from — the entered one; null until the person has approved a value (1.12.0). */
  in_use_one_rm_kg: number | null
  suggestion: OneRmSuggestion | null
}

/** THE abilities shape — in-app and /api/v1. */
export interface AbilitiesDto {
  /** Every person-level metric; null when not set. */
  metrics: Record<PersonMetric, MetricValueDto | null>
  /** Every exercise with an entered max or an estimate from the logs, by name. */
  exercises: ExerciseAbilityDto[]
  /** The person's own zone table (bpm / watts / pace are null without the ability they need). */
  zones: ZoneRow[]
}

/** The person's stored rows in the space. null on a DB error. */
export async function readAbilityRows(supabase: SupabaseClient, orgId: string, userId: string): Promise<AbilityRecord[] | null> {
  const { data, error } = await supabase.from('athlete_abilities').select(ABILITY_COLUMNS).eq('org_id', orgId).eq('user_id', userId)
  if (error) {
    console.error('[ability] read failed', error.message)
    return null
  }
  return (data ?? []) as unknown as AbilityRecord[]
}

function metricsOf(rows: AbilityRecord[]): Record<PersonMetric, MetricValueDto | null> {
  const out = Object.fromEntries(PERSON_METRICS.map((m) => [m, null])) as Record<PersonMetric, MetricValueDto | null>
  for (const r of rows) {
    if (!isPersonMetric(r.metric)) continue
    out[r.metric] = { value: Number(r.value), source: r.source, measured_on: r.measured_on ?? null, note: r.note ?? null, updated_at: r.updated_at }
  }
  return out
}

/** Names of exercises by id — soft-deleted ones included (a logged max keeps its name). */
async function exerciseNames(supabase: SupabaseClient, ids: string[]): Promise<Map<string, string> | null> {
  const out = new Map<string, string>()
  const IN_CHUNK = 200
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const { data, error } = await supabase.from('exercises').select('id, name').in('id', ids.slice(i, i + IN_CHUNK))
    if (error) {
      console.error('[ability] exercise names failed', error.message)
      return null
    }
    for (const e of (data ?? []) as Array<{ id: string; name: string }>) out.set(e.id, e.name)
  }
  return out
}

/** The abilities of one person: what they entered, what their logs say, and their zones. null on a DB error. */
export async function readAbilities(supabase: SupabaseClient, orgId: string, userId: string): Promise<AbilitiesDto | null> {
  const [rows, sets, ownZones] = await Promise.all([readAbilityRows(supabase, orgId, userId), readLoggedSets(supabase, orgId, userId), readOwnZones(supabase, orgId, userId)])
  if (!rows || !sets || !ownZones) return null
  const estimates = estimatesFromSets(sets)
  const entered = new Map<string, EnteredMaxDto>()
  for (const r of rows) {
    if (r.metric !== 'one_rm_kg' || !r.exercise_id) continue
    entered.set(r.exercise_id, { one_rm_kg: Number(r.value), source: r.source, basis: r.basis ?? null, measured_on: r.measured_on ?? null, note: r.note ?? null, updated_at: r.updated_at })
  }
  const ids = [...new Set([...entered.keys(), ...estimates.keys()])]
  const names = await exerciseNames(supabase, ids)
  if (!names) return null

  const exercises: ExerciseAbilityDto[] = ids.flatMap((id) => {
    const e = entered.get(id) ?? null
    const est = estimates.get(id) ?? null
    const effective = effectiveOneRm(e?.one_rm_kg ?? null, est?.one_rm_kg ?? null)
    if (!effective) return []
    return [{
      exercise: { id, name: names.get(id) ?? '' },
      entered: e,
      estimated: est,
      effective_one_rm_kg: effective.value,
      in_use_one_rm_kg: e?.one_rm_kg ?? null,
      suggestion: suggestionFor(e?.one_rm_kg ?? null, est?.one_rm_kg ?? null),
    }]
  })
  exercises.sort((a, b) => a.exercise.name.localeCompare(b.exercise.name, 'sv') || a.exercise.id.localeCompare(b.exercise.id))

  const metrics = metricsOf(rows)
  return {
    metrics,
    exercises,
    zones: zoneTable({
      max_hr_bpm: metrics.max_hr_bpm?.value,
      ftp_w: metrics.ftp_w?.value,
      threshold_pace_s_per_km: metrics.threshold_pace_s_per_km?.value,
      own_zones: ownZones,
    }),
  }
}

/**
 * The compact abilities the guides of these rows can use — and nothing else: the three conversion
 * metrics only when a row asks for them, the approved 1RM only of the exercises with a percent_rm
 * load. A workout that asks for nothing costs no query. null on a DB error.
 */
export async function effectiveAbilities(supabase: SupabaseClient, orgId: string, userId: string, rows: GuideRow[]): Promise<EffectiveAbilities | null> {
  const needs = abilityNeeds(rows)
  if (needsNothing(needs)) return {}
  const stored = await readAbilityRows(supabase, orgId, userId)
  if (!stored) return null
  const out: EffectiveAbilities = {}
  const valueOf = (metric: PersonMetric) => {
    const r = stored.find((x) => x.metric === metric)
    return r ? Number(r.value) : undefined
  }
  if (needs.max_hr_bpm && valueOf('max_hr_bpm') !== undefined) out.max_hr_bpm = valueOf('max_hr_bpm')
  if (needs.ftp_w && valueOf('ftp_w') !== undefined) out.ftp_w = valueOf('ftp_w')
  if (needs.threshold_pace_s_per_km && valueOf('threshold_pace_s_per_km') !== undefined) out.threshold_pace_s_per_km = valueOf('threshold_pace_s_per_km')

  if (needs.zones) {
    const own = await readOwnZones(supabase, orgId, userId)
    if (!own) return null
    if (Object.keys(own).length > 0) out.own_zones = own
  }

  if (needs.one_rm_exercise_ids.length > 0) {
    // Only an APPROVED max turns a percentage into kilos (the owner's list 2026-12-16 §5: an
    // ability never changes without the person's yes — the estimate from the logs is a question
    // after the session, never a value in use). A "lighter start" answer lowers it for a while,
    // until a max is saved after the answer: that is what the person stands by now.
    const lighter = await lighterStartExercises(supabase, orgId, userId)
    if (!lighter) return null
    const oneRm: NonNullable<EffectiveAbilities['one_rm_kg']> = {}
    for (const id of needs.one_rm_exercise_ids) {
      const max = stored.find((r) => r.metric === 'one_rm_kg' && r.exercise_id === id)
      if (!max) continue
      const value = Number(max.value)
      const since = lighter.get(id)
      oneRm[id] = since !== undefined && Date.parse(max.updated_at) <= Date.parse(since)
        ? { value: roundToPlate(value * LIGHTER_START_FACTOR), source: 'entered', lighter_start: true }
        : { value, source: 'entered' }
    }
    if (Object.keys(oneRm).length > 0) out.one_rm_kg = oneRm
  }
  return out
}
