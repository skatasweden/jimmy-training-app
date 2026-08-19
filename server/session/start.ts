/**
 * Start a session — THE engine for both shapes (D4): a program day of the caller's own assignment
 * or an ad hoc workout (slice 7b favourites). Self-only: `athlete_user_id = caller`, never from
 * the body; the local service bypass (userId null) has no self → 403. Binds (G3): the assignment
 * must be inside the org AND owned by the caller (uniform 404 — same rule as
 * requireBoundOwnedObject), the day must belong to its program, the workout must be live. The
 * snapshot is built from the SAME readWorkout() the coach builder uses. The one-in-progress rule
 * (D3) is the partial UNIQUE → 409 session_in_progress + the open session's id.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { readAssignmentRow } from '../assignment/read.js'
import { readProgramsWithDays } from '../program/read.js'
import type { ProgramDayDto } from '../program/shared.js'
import { readWorkout } from '../workout/read.js'
import { findOpenSessionId, readSession } from './read.js'
import { buildSnapshot } from './snapshot.js'
import type { SessionDto } from './shared.js'
import { normalizeStart, START_FIELDS } from './validate.js'

const UNIQUE_VIOLATION = '23505'

export type StartSessionResult =
  | { ok: true; session: SessionDto }
  | { ok: false; status: 400 | 403 | 404 | 409 | 500; error: string; session_id?: string }

export async function startSession(supabase: SupabaseClient, orgId: string, actorUserId: string | null, body: unknown): Promise<StartSessionResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'invalid_body' }
  if (!actorUserId) return { ok: false, status: 403, error: 'forbidden' } // the local service bypass has no self
  const v = normalizeStart(pickAllowed(body as Record<string, unknown>, START_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }

  let workoutId: string
  let assignmentId: string | null = null
  let programDayId: string | null = null
  let day: ProgramDayDto | null = null
  let program: { id: string; name: string; schedule_mode: 'sequence' | 'weekly' } | null = null

  const input = v.value
  if (input.kind === 'day') {
    const a = await readAssignmentRow(supabase, orgId, input.assignment_id)
    // G3 + G6: inside the org AND the caller's own — anything else is the uniform object denial.
    if (!a || a.athlete_user_id.toLowerCase() !== actorUserId.toLowerCase()) return { ok: false, status: 404, error: 'not_found' }
    if (a.status !== 'active') return { ok: false, status: 409, error: 'not_active' }
    const programs = await readProgramsWithDays(supabase, orgId, [a.program_id])
    if (!programs) return { ok: false, status: 500, error: 'create_failed' }
    const p = programs.get(a.program_id)
    if (!p || p.deleted) return { ok: false, status: 404, error: 'not_found' }
    const d = p.days.find((x) => x.id === input.program_day_id) ?? null
    if (!d) return { ok: false, status: 400, error: 'invalid_program_day' }
    if (!d.workout_id) return { ok: false, status: 400, error: 'rest_day' }
    if (d.workout?.deleted) return { ok: false, status: 409, error: 'workout_unavailable' }
    workoutId = d.workout_id
    assignmentId = a.id
    programDayId = d.id
    day = d
    program = { id: p.id, name: p.name, schedule_mode: p.schedule_mode }
  } else {
    workoutId = input.workout_id
  }

  // G3: a live workout of the org (readWorkout filters org_id + deleted_at IS NULL).
  const workout = await readWorkout(supabase, orgId, workoutId)
  if (!workout) return { ok: false, status: input.kind === 'day' ? 409 : 400, error: input.kind === 'day' ? 'workout_unavailable' : 'invalid_workout' }

  const snapshot = buildSnapshot(workout, day, program)
  const { data, error } = await supabase
    .from('workout_sessions')
    .insert({
      org_id: orgId,
      athlete_user_id: actorUserId,
      assignment_id: assignmentId,
      program_day_id: programDayId,
      workout_id: workout.id,
      prescription_snapshot: snapshot,
    })
    .select('id')
    .single()
  if (error || !data) {
    if (error?.code === UNIQUE_VIOLATION) {
      const open = await findOpenSessionId(supabase, orgId, actorUserId)
      return { ok: false, status: 409, error: 'session_in_progress', session_id: open ?? undefined }
    }
    console.error('[session] start failed', error?.message)
    return { ok: false, status: 500, error: 'create_failed' }
  }
  const dto = await readSession(supabase, orgId, (data as { id: string }).id)
  if (!dto) return { ok: false, status: 500, error: 'create_failed' }
  return { ok: true, session: dto }
}
