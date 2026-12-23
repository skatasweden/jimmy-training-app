/**
 * Write side of abilities — THE engine for every path (the abilities page now, /api/v1 and the MCP
 * tools through it). One current value per (space, person, metric, exercise): a write replaces it
 * (upsert on the unique index), a delete removes it — a setting, not a record. Every write answers
 * the fresh AbilitiesDto, so the caller sees the new zones / the new effective max at once.
 * Self-only: the route passes the caller's own user id; nobody writes another person's abilities.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import {
  EXERCISE_MAX_FIELDS, METRIC_FIELDS, isPersonMetric, normalizeExerciseMaxInput, normalizeMetricInput,
  type AbilityMetric, type AbilityWrite,
} from './metrics.js'
import { readAbilities, type AbilitiesDto } from './read.js'

export type AbilityResult =
  | { ok: true; abilities: AbilitiesDto }
  | { ok: false; status: 400 | 500; error: string }

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

async function answer(supabase: SupabaseClient, orgId: string, userId: string): Promise<AbilityResult> {
  const abilities = await readAbilities(supabase, orgId, userId)
  return abilities ? { ok: true, abilities } : { ok: false, status: 500, error: 'read_failed' }
}

async function upsert(supabase: SupabaseClient, orgId: string, userId: string, metric: AbilityMetric, exerciseId: string | null, write: AbilityWrite): Promise<boolean> {
  const { error } = await supabase
    .from('athlete_abilities')
    .upsert({ org_id: orgId, user_id: userId, metric, exercise_id: exerciseId, ...write }, { onConflict: 'org_id,user_id,metric,exercise_id' })
  if (error) console.error('[ability] write failed', error.message)
  return !error
}

async function remove(supabase: SupabaseClient, orgId: string, userId: string, metric: AbilityMetric, exerciseId: string | null): Promise<boolean> {
  let query = supabase.from('athlete_abilities').delete().eq('org_id', orgId).eq('user_id', userId).eq('metric', metric)
  query = exerciseId ? query.eq('exercise_id', exerciseId) : query.is('exercise_id', null)
  const { error } = await query
  if (error) console.error('[ability] delete failed', error.message)
  return !error
}

/** PUT a person-level metric: `{ value, measured_on?, note? }`. The per-exercise 1RM is not a metric here (400 invalid_metric). */
export async function setMetric(supabase: SupabaseClient, orgId: string, userId: string, metric: string, body: unknown): Promise<AbilityResult> {
  if (!isPersonMetric(metric)) return { ok: false, status: 400, error: 'invalid_metric' }
  if (!isObject(body)) return { ok: false, status: 400, error: 'invalid_body' }
  const v = normalizeMetricInput(metric, pickAllowed(body, METRIC_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  if (!(await upsert(supabase, orgId, userId, metric, null, v.value))) return { ok: false, status: 500, error: 'update_failed' }
  return answer(supabase, orgId, userId)
}

/** Remove a person-level metric (removing one that is not set is fine). */
export async function deleteMetric(supabase: SupabaseClient, orgId: string, userId: string, metric: string): Promise<AbilityResult> {
  if (!isPersonMetric(metric)) return { ok: false, status: 400, error: 'invalid_metric' }
  if (!(await remove(supabase, orgId, userId, metric, null))) return { ok: false, status: 500, error: 'delete_failed' }
  return answer(supabase, orgId, userId)
}

/**
 * PUT the max of one exercise: `{ one_rm_kg }` (the number itself) or `{ from_set: { weight_kg,
 * reps, formula? } }` (a heavy set — the server does the formula and keeps the set as `basis`),
 * each with optional `measured_on` / `note`. The route has bound the exercise to the shared list.
 */
export async function setExerciseMax(supabase: SupabaseClient, orgId: string, userId: string, exerciseId: string, body: unknown): Promise<AbilityResult> {
  if (!isObject(body)) return { ok: false, status: 400, error: 'invalid_body' }
  const v = normalizeExerciseMaxInput(pickAllowed(body, EXERCISE_MAX_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  if (!(await upsert(supabase, orgId, userId, 'one_rm_kg', exerciseId, v.value))) return { ok: false, status: 500, error: 'update_failed' }
  return answer(supabase, orgId, userId)
}

/** Remove the entered max of one exercise — percentages of it have no kilos until a new one is saved (an estimate from the logs is only suggested). */
export async function deleteExerciseMax(supabase: SupabaseClient, orgId: string, userId: string, exerciseId: string): Promise<AbilityResult> {
  if (!(await remove(supabase, orgId, userId, 'one_rm_kg', exerciseId))) return { ok: false, status: 500, error: 'delete_failed' }
  return answer(supabase, orgId, userId)
}
