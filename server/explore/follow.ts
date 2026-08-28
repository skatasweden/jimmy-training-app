/**
 * Follow = deep copy + self-assign, one tap (spec 2026-08-28 §2.4). The TS engine validates and
 * decides; the RPC program_deep_copy does the mechanical row duplication + the assignment in ONE
 * transaction. The copy ALWAYS lands in the caller's personal space. Storage objects are copied
 * best-effort AFTER commit — a media failure logs and continues (rows are the record, media is
 * convenience). The creator is never notified and never sees the follower.
 */
import type { Context } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ensurePersonalOrg } from '../organization/personal.js'
import { isValidIsoDate, todayIso } from '../program-schedule/next.js'
import { copyCover } from '../media/cover.js'
import { copyExerciseMediaAcrossOrgs } from '../exercise/media.js'

const UNIQUE_VIOLATION = '23505'

interface CopyPair { source_id: string; copy_id: string }
interface DeepCopyResult {
  program_id: string
  assignment_id: string
  program_copied: boolean
  copied_exercises: CopyPair[]
  copied_workouts: CopyPair[]
}

export type FollowResult =
  | { ok: true; org_id: string; program_id: string; assignment_id: string }
  | { ok: false; status: 403 | 404 | 409 | 500; error: string }

export async function followProgram(
  supabase: SupabaseClient,
  c: Context,
  userId: string | null,
  programId: string,
  date: string | null,
): Promise<FollowResult> {
  if (!userId) return { ok: false, status: 403, error: 'forbidden' } // the local service bypass has no self

  // Pre-bind for a clean uniform 404 (the RPC re-checks inside the transaction — G3).
  const { data: source, error: srcErr } = await supabase
    .from('programs')
    .select('id, org_id, org:organizations!inner(deleted_at)')
    .eq('id', programId)
    .eq('visibility', 'public')
    .is('deleted_at', null)
    .is('org.deleted_at', null)
    .maybeSingle()
  if (srcErr) {
    console.error('[follow] source read failed', srcErr.message)
    return { ok: false, status: 500, error: 'follow_failed' }
  }
  if (!source) return { ok: false, status: 404, error: 'not_found' }

  const personal = await ensurePersonalOrg(supabase, c, userId)
  if (!personal.ok) return { ok: false, status: 500, error: 'follow_failed' }

  const params = {
    p_source_program_id: programId,
    p_org_id: personal.org.id,
    p_athlete_user_id: userId,
    p_start_date: date && isValidIsoDate(date) ? date : todayIso(),
  }
  let { data, error } = await supabase.rpc('program_deep_copy', params)
  if (error && error.code === UNIQUE_VIOLATION) {
    // Either the one-open assignment (the common re-follow) or a lost concurrent-copy race
    // against the UNIQUE source indexes. ONE retry disambiguates: a raced copy now dedupes and
    // succeeds; an open assignment conflicts again → 409.
    ;({ data, error } = await supabase.rpc('program_deep_copy', params))
  }
  if (error || !data) {
    if (error?.code === UNIQUE_VIOLATION || (error?.message ?? '').includes('duplicate key')) return { ok: false, status: 409, error: 'already_assigned' }
    if ((error?.message ?? '').includes('invalid_source')) return { ok: false, status: 404, error: 'not_found' }
    console.error('[follow] deep copy failed', error?.message)
    return { ok: false, status: 500, error: 'follow_failed' }
  }
  const r = data as unknown as DeepCopyResult

  // Best-effort media copy after commit (rows are the record, media is convenience).
  for (const pair of r.copied_exercises ?? []) {
    await copyExerciseMediaAcrossOrgs(supabase, { fromOrgId: source.org_id, toOrgId: personal.org.id, fromId: pair.source_id, toId: pair.copy_id })
  }
  for (const pair of r.copied_workouts ?? []) {
    await copyCover(supabase, { owner: 'workout', orgId: personal.org.id, fromOrgId: source.org_id, fromId: pair.source_id, toId: pair.copy_id })
  }
  if (r.program_copied) {
    await copyCover(supabase, { owner: 'program', orgId: personal.org.id, fromOrgId: source.org_id, fromId: programId, toId: r.program_id })
  }

  return { ok: true, org_id: personal.org.id, program_id: r.program_id, assignment_id: r.assignment_id }
}
