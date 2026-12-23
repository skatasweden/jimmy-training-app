/**
 * Learning from the logs (spec 2026-11-23 §4.4) — calculated on read, never stored.
 *
 *   estimated 1RM   per exercise: the best Epley value over the person's logged sets of the last
 *                   90 days — sets of completed, not soft-deleted sessions, not skipped, with
 *                   kilos and 1–12 reps. The estimate carries the set it came from and what the
 *                   other three formulas say about that same set.
 *   effective 1RM   entered ?? estimated — a number to show, kept for 1.4.0 readers. The kilos of
 *                   "80 % of 1RM" come from the entered value only (read.ts effectiveAbilities).
 *   suggestion      nothing entered yet, or the logs say at least 2.5 % more than the entered value
 *                   → suggest the estimate. The system never changes an entered value itself, and
 *                   never suggests lowering one.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { estimateAllFormulas, ONE_RM_REPS_MAX, oneRmRaw, SYSTEM_FORMULA, type OneRmFormula } from './formulas.js'

export const LEARN_WINDOW_DAYS = 90
/** The logs must point at least this much above the entered value before a suggestion is made. */
export const SUGGEST_FACTOR = 1.025

/** One logged set that can carry a 1RM estimate. */
export interface LoggedSet {
  exercise_id: string
  weight_kg: number
  reps: number
  session_id: string
  /** The session's completed_at (ISO 8601). */
  date: string
}

export interface OneRmEstimate {
  one_rm_kg: number
  formula: typeof SYSTEM_FORMULA
  from: { weight_kg: number; reps: number; session_id: string; date: string }
  alternatives: Record<Exclude<OneRmFormula, typeof SYSTEM_FORMULA>, number>
}

export interface OneRmSuggestion {
  one_rm_kg: number
  /** logged_more: the logs point above the approved max; no_max_yet (1.12.0): nothing approved yet — approve the estimate to use it. */
  reason: 'logged_more' | 'no_max_yet'
}

/** Per exercise: the estimate from its best set (highest Epley value; the newest set wins a tie). Pure. */
export function estimatesFromSets(sets: LoggedSet[]): Map<string, OneRmEstimate> {
  const best = new Map<string, { set: LoggedSet; raw: number }>()
  for (const set of sets) {
    const raw = oneRmRaw(set.weight_kg, set.reps)
    if (raw === null) continue
    const cur = best.get(set.exercise_id)
    if (!cur || raw > cur.raw || (raw === cur.raw && set.date > cur.set.date)) best.set(set.exercise_id, { set, raw })
  }
  const out = new Map<string, OneRmEstimate>()
  for (const [exerciseId, { set }] of best) {
    const all = estimateAllFormulas(set.weight_kg, set.reps)
    if (!all) continue
    const { [SYSTEM_FORMULA]: oneRm, ...alternatives } = all
    out.set(exerciseId, {
      one_rm_kg: oneRm,
      formula: SYSTEM_FORMULA,
      from: { weight_kg: set.weight_kg, reps: set.reps, session_id: set.session_id, date: set.date },
      alternatives,
    })
  }
  return out
}

/** entered ?? estimated, to show — never what a percentage is taken of. null when there is neither. Pure. */
export function effectiveOneRm(entered: number | null, estimated: number | null): { value: number; source: 'entered' | 'estimated' } | null {
  if (entered !== null) return { value: entered, source: 'entered' }
  if (estimated !== null) return { value: estimated, source: 'estimated' }
  return null
}

/** Nothing entered yet, or the logs say clearly more than the entered value → suggest the estimate. Pure. */
export function suggestionFor(entered: number | null, estimated: number | null): OneRmSuggestion | null {
  if (estimated === null) return null
  if (entered === null) return { one_rm_kg: estimated, reason: 'no_max_yet' }
  return estimated >= entered * SUGGEST_FACTOR ? { one_rm_kg: estimated, reason: 'logged_more' } : null
}

const PAGE = 1000

interface LogRow {
  exercise_id: string
  reps: number
  weight_kg: number | string
  session_id: string
  workout_sessions: { completed_at: string } | Array<{ completed_at: string }> | null
}

/**
 * The person's sets that can carry an estimate, read in pages (the API caps one answer at 1000
 * rows and a keen lifter logs more than that in 90 days). `exerciseIds` narrows the read to the
 * exercises a workout needs; omitted = every exercise. null on a DB error.
 */
export async function readLoggedSets(
  supabase: SupabaseClient,
  orgId: string,
  userId: string,
  opts: { exerciseIds?: string[]; now?: Date } = {},
): Promise<LoggedSet[] | null> {
  if (opts.exerciseIds && opts.exerciseIds.length === 0) return []
  const since = new Date((opts.now ?? new Date()).getTime() - LEARN_WINDOW_DAYS * 86_400_000).toISOString()
  const out: LoggedSet[] = []
  for (let from = 0; ; from += PAGE) {
    let query = supabase
      .from('set_logs')
      .select('exercise_id, reps, weight_kg, session_id, workout_sessions!inner(completed_at)')
      .eq('workout_sessions.org_id', orgId)
      .eq('workout_sessions.athlete_user_id', userId)
      .eq('workout_sessions.status', 'completed')
      .is('workout_sessions.deleted_at', null)
      .eq('workout_sessions.is_test', false)
      .gte('workout_sessions.completed_at', since)
      .neq('outcome', 'skipped')
      .gt('weight_kg', 0)
      .gte('reps', 1)
      .lte('reps', ONE_RM_REPS_MAX)
    if (opts.exerciseIds) query = query.in('exercise_id', opts.exerciseIds)
    const { data, error } = await query.order('id').range(from, from + PAGE - 1)
    if (error) {
      console.error('[ability] logged sets read failed', error.message)
      return null
    }
    const rows = (data ?? []) as unknown as LogRow[]
    for (const r of rows) {
      const session = Array.isArray(r.workout_sessions) ? r.workout_sessions[0] : r.workout_sessions
      const weight = Number(r.weight_kg)
      if (!session?.completed_at || !Number.isFinite(weight)) continue
      out.push({ exercise_id: r.exercise_id, weight_kg: weight, reps: r.reps, session_id: r.session_id, date: session.completed_at })
    }
    if (rows.length < PAGE) return out
  }
}
