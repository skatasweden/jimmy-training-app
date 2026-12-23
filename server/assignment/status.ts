/**
 * The status machine (D2): pause / resume / complete / cancel. The legal moves are TRANSITION_TABLE
 * (validate.ts); an illegal one is 409 invalid_transition. The UPDATE is guarded by the current
 * status (`.eq('status', from)`) so two racing transitions cannot both win. ended_at is set with
 * the terminal status in the same statement (DB CHECK keeps the pair consistent).
 *
 * Resume (2026-12-23) goes through the RPC assignment_resume: one transaction pauses the program
 * that was active and moves a weekly plan by the whole weeks the pause lasted. Stopping a program
 * leaves its open session alone; the answer names it (`open_session_id`).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pauseShiftDays, todayIso } from '../program-schedule/next.js'
import { activeAssignments } from './begin.js'
import { readAssignment, readAssignmentRow } from './read.js'
import { ASSIGNMENT_COLUMNS, type AssignmentDto, type AssignmentRowRecord } from './shared.js'
import { isTerminal, TRANSITION_TABLE, type Transition } from './validate.js'

export type TransitionResult =
  | { ok: true; assignment: AssignmentDto }
  | { ok: false; status: 404 | 409 | 500; error: string }

/** paused → active. false = it was not paused any more (lost the race); null on a DB error. */
async function resume(supabase: SupabaseClient, row: AssignmentRowRecord, today: string): Promise<boolean | null> {
  const { data: program, error: programError } = await supabase.from('programs').select('schedule_mode').eq('id', row.program_id).maybeSingle()
  let readError = programError
  let shift = 0
  if ((program as { schedule_mode: string } | null)?.schedule_mode === 'weekly' && row.paused_at) {
    const left = await supabase
      .from('assignment_plan_items')
      .select('scheduled_date')
      .eq('assignment_id', row.id).eq('org_id', row.org_id)
      .eq('status', 'planned').eq('is_optional', false).not('workout_id', 'is', null)
      .gte('scheduled_date', todayIso(new Date(row.paused_at)))
      .order('scheduled_date').limit(1).maybeSingle()
    readError = left.error
    shift = pauseShiftDays(row.paused_at, row.start_date, today, (left.data as { scheduled_date: string } | null)?.scheduled_date)
  }
  const { data, error } = readError ? { data: null, error: readError } : await supabase.rpc('assignment_resume', {
    p_assignment_id: row.id,
    p_org_id: row.org_id,
    p_shift_days: shift,
  })
  if (error) {
    console.error('[assignment] resume failed', error.message)
    return null
  }
  return data === true
}

/** The session of this assignment that is still in progress, or null. */
async function openSessionId(supabase: SupabaseClient, assignmentId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('workout_sessions')
    .select('id')
    .eq('assignment_id', assignmentId)
    .eq('status', 'in_progress')
    .is('deleted_at', null)
    .limit(1)
    .maybeSingle()
  if (error) console.error('[assignment] open session read failed', error.message)
  return (data as { id: string } | null)?.id ?? null
}

export async function transitionAssignment(supabase: SupabaseClient, orgId: string, assignmentId: string, transition: Transition, date: string | null): Promise<TransitionResult> {
  const row = await readAssignmentRow(supabase, orgId, assignmentId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  const rule = TRANSITION_TABLE[transition]
  if (!rule.from.includes(row.status)) return { ok: false, status: 409, error: 'invalid_transition' }

  const paused = transition === 'resume' ? await activeAssignments(supabase, orgId, row.athlete_user_id) : undefined
  if (transition === 'resume') {
    const resumed = await resume(supabase, row, date ?? todayIso())
    if (resumed === null) return { ok: false, status: 500, error: 'update_failed' }
    if (!resumed) return { ok: false, status: 409, error: 'invalid_transition' }
  } else {
    const { data, error } = await supabase
      .from('program_assignments')
      .update({ status: rule.to, ended_at: isTerminal(rule.to) ? new Date().toISOString() : null })
      .eq('id', assignmentId)
      .eq('org_id', orgId)
      .eq('status', row.status)
      .select(ASSIGNMENT_COLUMNS)
      .maybeSingle()
    if (error) {
      console.error('[assignment] transition failed', error.message)
      return { ok: false, status: 500, error: 'update_failed' }
    }
    if (!data) return { ok: false, status: 409, error: 'invalid_transition' } // lost the race
  }
  const dto = await readAssignment(supabase, orgId, assignmentId, date)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  if (paused) dto.paused_assignments = paused
  if (isTerminal(rule.to)) dto.open_session_id = await openSessionId(supabase, assignmentId)
  return { ok: true, assignment: dto }
}
