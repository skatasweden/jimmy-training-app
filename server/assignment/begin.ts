/**
 * What the ways to begin a program share (assign / follow your own: create.ts, follow a public
 * one: server/explore/follow.ts, resume: status.ts). A person trains ONE program at a time
 * (2026-12-23): the RPCs pause the active one in the same transaction, and the answer names it so
 * the app and an AI can say what happened.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { defaultStartDate } from '../program-schedule/next.js'
import type { ScheduleMode } from '../program/validate.js'
import type { PausedAssignment } from './shared.js'

/** The person's active program in this space: what beginning another one pauses. Read it BEFORE the RPC. */
export async function activeAssignments(supabase: SupabaseClient, orgId: string, athleteUserId: string): Promise<PausedAssignment[]> {
  const { data, error } = await supabase
    .from('program_assignments')
    .select('id, program_id, program:programs(name)')
    .eq('org_id', orgId)
    .eq('athlete_user_id', athleteUserId)
    .eq('status', 'active')
  if (error) console.error('[assignment] active read failed', error.message)
  return ((data ?? []) as unknown as Array<{ id: string; program_id: string; program: { name: string } | null }>)
    .map((a) => ({ id: a.id, program_id: a.program_id, program_name: a.program?.name ?? '' }))
}

type StartProgram = { schedule_mode: ScheduleMode; days: Parameters<typeof defaultStartDate>[1] }

/** The start date when nobody chose one (defaultStartDate) for a stored program. null on a DB error. */
export async function readDefaultStartDate(supabase: SupabaseClient, programId: string, today: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('programs')
    .select('schedule_mode, days:program_days(week_number, weekday, workout_id, is_optional)')
    .eq('id', programId)
    .maybeSingle()
  if (error || !data) {
    console.error('[assignment] start date read failed', error?.message)
    return null
  }
  const p = data as unknown as StartProgram
  return defaultStartDate(p.schedule_mode, p.days, today)
}
