/**
 * Duplicate a workout = read the source (rows included) and call the SAME create engine with a
 * "(kopia)" name and the rows minus their ids. ONE write path per capability: a copy is a create.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { createWorkout, type CreateWorkoutResult } from './create.js'
import { readWorkout } from './read.js'
import { WORKOUT_NAME_MAX } from './validate.js'

export const COPY_SUFFIX = ' (kopia)'

export function copyName(name: string): string {
  const max = WORKOUT_NAME_MAX - COPY_SUFFIX.length
  const base = name.length > max ? name.slice(0, max).trimEnd() : name
  return `${base}${COPY_SUFFIX}`
}

export type DuplicateWorkoutResult = CreateWorkoutResult | { ok: false; status: 404; error: 'not_found' }

export async function duplicateWorkout(supabase: SupabaseClient, orgId: string, actorUserId: string | null, workoutId: string): Promise<DuplicateWorkoutResult> {
  const source = await readWorkout(supabase, orgId, workoutId)
  if (!source) return { ok: false, status: 404, error: 'not_found' }
  return createWorkout(supabase, orgId, actorUserId, {
    name: copyName(source.name),
    description: source.description,
    est_duration_min: source.est_duration_min,
    tags: source.tags,
    // Rows whose exercise has since been retired (soft-deleted) are not copied: the row engine only
    // binds LIVE exercises, and a copy is a new prescription, not history.
    rows: source.rows.filter((r) => !r.exercise?.deleted).map((r) => ({ exercise_id: r.exercise_id, superset_group: r.superset_group, prescription: r.prescription })),
  })
}
