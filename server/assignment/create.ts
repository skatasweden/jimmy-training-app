/**
 * Create an assignment — THE engine both entry points use (coach `POST /:orgId`, self
 * `POST /:orgId/self`; /api/v1 later). Binds (G3): the program must be a LIVE program of the org,
 * the athlete a CURRENT member of the org (any role — coaches train too). The one-open rule (D3)
 * is the partial UNIQUE index → 409 already_assigned. A person has one ACTIVE program: the RPC
 * pauses the one that was, and the answer names it (`paused_assignments`). org_id / assigned_by /
 * status are set here, never from the body (G5).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { checkMembership, pickAllowed } from '../middleware/org-access.js'
import { todayIso } from '../program-schedule/next.js'
import { activeAssignments, readDefaultStartDate } from './begin.js'
import { readAssignment } from './read.js'
import type { AssignmentDto } from './shared.js'
import { CREATE_FIELDS, normalizeCreate, SELF_CREATE_FIELDS } from './validate.js'

const UNIQUE_VIOLATION = '23505'

export type CreateAssignmentResult =
  | { ok: true; assignment: AssignmentDto }
  | { ok: false; status: 400 | 403 | 409 | 500; error: string }

export interface CreateAssignmentOptions {
  /** self-assign: athlete = actor; body may carry program_id + start_date only. */
  self: boolean
  /** The caller's local day for the returned schedule (?date=); null → the UTC day. */
  date?: string | null
}

export async function createAssignment(
  supabase: SupabaseClient,
  orgId: string,
  actorUserId: string | null,
  body: unknown,
  opts: CreateAssignmentOptions,
): Promise<CreateAssignmentResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'invalid_body' }
  if (opts.self && !actorUserId) return { ok: false, status: 403, error: 'forbidden' } // the local service bypass has no self
  const v = normalizeCreate(pickAllowed(body as Record<string, unknown>, opts.self ? SELF_CREATE_FIELDS : CREATE_FIELDS), opts.self)
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  const athleteUserId = opts.self ? (actorUserId as string) : (v.value.athlete_user_id as string)

  // G3: program live inside the org.
  const { data: program, error: pErr } = await supabase
    .from('programs')
    .select('id')
    .eq('id', v.value.program_id)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .maybeSingle()
  if (pErr) {
    console.error('[assignment] program bind failed', pErr.message)
    return { ok: false, status: 500, error: 'create_failed' }
  }
  if (!program) return { ok: false, status: 400, error: 'invalid_program' }

  // G3 for a body-carried user id: a current member of THIS org (self is a member by G2).
  if (!opts.self && !(await checkMembership(supabase, athleteUserId, orgId))) return { ok: false, status: 400, error: 'invalid_athlete' }

  // A sent start date is kept. Otherwise today, or the coming Monday when a weekly program would
  // start behind; today = the caller's local day (?date=), else the UTC day (D7).
  const startDate = v.value.start_date ?? (await readDefaultStartDate(supabase, v.value.program_id, opts.date ?? todayIso()))
  if (!startDate) return { ok: false, status: 500, error: 'create_failed' }
  const paused = await activeAssignments(supabase, orgId, athleteUserId)

  const { data, error } = await supabase.rpc('assignment_create_with_plan', {
    p_org_id: orgId,
    p_program_id: v.value.program_id,
    p_athlete_user_id: athleteUserId,
    p_assigned_by: actorUserId,
    p_start_date: startDate,
    p_notes: v.value.notes,
  })
  if (error || !data) {
    if (error?.code === UNIQUE_VIOLATION || (error?.message ?? '').includes('duplicate key')) return { ok: false, status: 409, error: 'already_assigned' }
    if ((error?.message ?? '').includes('invalid_program')) return { ok: false, status: 400, error: 'invalid_program' }
    console.error('[assignment] create failed', error?.message)
    return { ok: false, status: 500, error: 'create_failed' }
  }
  const dto = await readAssignment(supabase, orgId, data as string, opts.date ?? null)
  if (!dto) return { ok: false, status: 500, error: 'create_failed' }
  return { ok: true, assignment: { ...dto, paused_assignments: paused } }
}
