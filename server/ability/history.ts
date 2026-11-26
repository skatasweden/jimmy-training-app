/**
 * Ability history (2026-11-26, migration 20261126000023): every value an ability has had, newest
 * first — so progress can be shown over time. The rows are appended by the database trigger on
 * athlete_abilities in the same statement as each change (set → the value, removed → value null);
 * this module only reads them. Self-only, like every ability read: the route passes the caller.
 *
 * What the logs teach (the estimated 1RM) is not in here — it is calculated on read from set_logs
 * (learn.ts) and never stored.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { isUuid } from '../assignment-plan/validate.js'
import { ABILITY_METRICS, type AbilityMetric, type AbilitySource } from './metrics.js'

/** The engine returns at most this many entries (the v1 page slices them). */
export const HISTORY_MAX = 500

const HISTORY_COLUMNS = 'metric, exercise_id, value, source, basis, measured_on, note, recorded_at, exercise:exercises(name)'

export interface AbilityHistoryEntry {
  metric: AbilityMetric
  exercise_id: string | null
  exercise_name: string | null
  /** null = the value was removed at `recorded_at`. */
  value: number | null
  source: AbilitySource | null
  basis: Record<string, unknown> | null
  measured_on: string | null
  note: string | null
  recorded_at: string
}

export type HistoryResult =
  | { ok: true; entries: AbilityHistoryEntry[] }
  | { ok: false; status: 400 | 500; error: string }

/** Filters are optional: `metric` (one of ABILITY_METRICS), `exercise_id` (the 1RM of one lift). */
export async function readAbilityHistory(
  supabase: SupabaseClient,
  orgId: string,
  userId: string,
  filter: { metric?: string | null; exercise_id?: string | null } = {},
): Promise<HistoryResult> {
  const metric = filter.metric || null
  const exerciseId = filter.exercise_id || null
  if (metric !== null && !(ABILITY_METRICS as readonly string[]).includes(metric)) return { ok: false, status: 400, error: 'invalid_metric' }
  if (exerciseId !== null && !isUuid(exerciseId)) return { ok: false, status: 400, error: 'invalid_exercise' }

  let query = supabase
    .from('athlete_ability_history')
    .select(HISTORY_COLUMNS)
    .eq('org_id', orgId)
    .eq('user_id', userId)
  if (metric) query = query.eq('metric', metric)
  if (exerciseId) query = query.eq('exercise_id', exerciseId)
  const { data, error } = await query.order('recorded_at', { ascending: false }).limit(HISTORY_MAX)
  if (error) {
    console.error('[ability] history read failed', error.message)
    return { ok: false, status: 500, error: 'read_failed' }
  }
  const rows = (data ?? []) as unknown as Array<Omit<AbilityHistoryEntry, 'exercise_name' | 'value'> & { value: number | string | null; exercise: { name: string } | null }>
  return {
    ok: true,
    entries: rows.map(({ exercise, value, ...r }) => ({
      ...r,
      value: value === null ? null : Number(value),
      exercise_name: exercise?.name ?? null,
    })),
  }
}
