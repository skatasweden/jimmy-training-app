/**
 * The day engine — THE way program_days are written (create-with-days, PUT days, duplicate).
 * Validation is pure (validate.ts, in the program's mode); this file adds the DB-backed binds
 * (G3 for body-carried ids) and calls the atomic RPC:
 *   1. the program's mode + length_weeks are read from the DB (never from the body)
 *   2. every day id sent must be a day of THIS program (unknown / foreign → 400 invalid_day_id)
 *   3. every workout_id that is new to its day must be a LIVE workout of THIS org (one query, count
 *      must match). A day may keep the workout it already has although that was deleted since:
 *      otherwise one deleted workout would lock every edit of the program
 * then `program_replace_days` deletes the missing, upserts by id, inserts the new — one transaction.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeDays, type DayInput, type ScheduleMode } from './validate.js'
import { readProgram } from './read.js'
import type { ProgramDto } from './shared.js'
import { syncPlansForProgram } from '../assignment-plan/sync.js'

export type ReplaceDaysResult =
  | { ok: true; program: ProgramDto }
  | { ok: false; status: 400 | 404 | 500; error: string }

/** True iff every id is a live workout of `orgId`. Empty list is true (a program may be all rest markers / empty). */
export async function assertLiveOrgWorkouts(supabase: SupabaseClient, orgId: string, workoutIds: string[]): Promise<boolean> {
  const unique = [...new Set(workoutIds)]
  if (unique.length === 0) return true
  const { data, error } = await supabase.from('workouts').select('id').in('id', unique).eq('org_id', orgId).is('deleted_at', null)
  if (error || !data) {
    if (error) console.error('[program] workout bind failed', error.message)
    return false
  }
  return data.length === unique.length
}

/** Day id → the workout it has now, for ids that must all be days of `programId`; null when one is not. */
async function readDayWorkouts(supabase: SupabaseClient, programId: string, dayIds: string[]): Promise<Map<string, string | null> | null> {
  if (dayIds.length === 0) return new Map()
  const { data, error } = await supabase.from('program_days').select('id, workout_id').in('id', dayIds).eq('program_id', programId)
  if (error || !data) {
    if (error) console.error('[program] day bind failed', error.message)
    return null
  }
  return data.length === dayIds.length ? new Map(data.map((d) => [d.id as string, d.workout_id as string | null])) : null
}

/** The live program's mode + length (the shape the days must take). null → not a live program of this org. */
async function readMode(supabase: SupabaseClient, orgId: string, programId: string): Promise<{ schedule_mode: ScheduleMode; length_weeks: number | null } | null> {
  const { data, error } = await supabase
    .from('programs')
    .select('schedule_mode, length_weeks')
    .eq('id', programId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) {
    console.error('[program] mode read failed', error.message)
    return null
  }
  return (data as { schedule_mode: ScheduleMode; length_weeks: number | null } | null) ?? null
}

/**
 * Validate + bind + write. `daysBody` is the raw `days` array from the client. Returns the fresh
 * program (days re-read, ordered). `allowIds=false` (create/duplicate) refuses any client id.
 * `mode` may be passed by create.ts (the row was just inserted with it) to skip one read.
 */
export async function replaceProgramDays(
  supabase: SupabaseClient,
  orgId: string,
  programId: string,
  daysBody: unknown,
  opts: { allowIds: boolean; mode?: { schedule_mode: ScheduleMode; length_weeks: number | null } } = { allowIds: true },
): Promise<ReplaceDaysResult> {
  const mode = opts.mode ?? (await readMode(supabase, orgId, programId))
  if (!mode) return { ok: false, status: 404, error: 'not_found' }

  const v = normalizeDays(mode.schedule_mode, mode.length_weeks, daysBody)
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  const days: DayInput[] = v.value

  const ids = days.flatMap((d) => (d.id ? [d.id] : []))
  if (!opts.allowIds && ids.length > 0) return { ok: false, status: 400, error: 'invalid_day_id' }
  const stored = await readDayWorkouts(supabase, programId, ids)
  if (!stored) return { ok: false, status: 400, error: 'invalid_day_id' }
  const newWorkouts = days.flatMap((d) => (d.workout_id && !(d.id && stored.get(d.id) === d.workout_id) ? [d.workout_id] : []))
  if (!(await assertLiveOrgWorkouts(supabase, orgId, newWorkouts))) return { ok: false, status: 400, error: 'invalid_workout' }

  const { data, error } = await supabase.rpc('program_replace_days', { p_program_id: programId, p_org_id: orgId, p_days: days })
  if (error) {
    console.error('[program] replace days failed', error.message)
    return { ok: false, status: 500, error: 'days_failed' }
  }
  if (data !== true) return { ok: false, status: 404, error: 'not_found' }
  const program = await readProgram(supabase, orgId, programId)
  if (!program) return { ok: false, status: 404, error: 'not_found' }
  // Template sync (spec §2.4, plan DV2): every open follower's queue follows the new days. The
  // days write itself already committed above — a sync failure here is a distinct fan-out
  // failure (500 sync_failed), not a days-write failure.
  if (!(await syncPlansForProgram(supabase, orgId, programId, program))) {
    return { ok: false, status: 500, error: 'sync_failed' }
  }
  return { ok: true, program }
}
