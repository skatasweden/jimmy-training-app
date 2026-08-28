/**
 * Update + soft-delete a program's meta. G5: the body is copied through WRITABLE_FIELDS and
 * validated by the SAME normaliser as create; org_id / slug / created_by / deleted_at can never
 * be written here. Slug is stable after create. Days are NOT touched here — days.ts owns them.
 *
 * The two cross-row rules live here because they need the current row (D3, D15):
 *   - schedule_mode may change ONLY while the program has no days (409 mode_locked); switching to
 *     weekly without a length gets the default, switching to sequence clears it
 *   - length_weeks must fit the mode (400 invalid_length_weeks on a sequence program) and may
 *     never shrink below the highest planned week (400 invalid_length_weeks)
 *   - (slice 6) the mode is ALSO locked while ANY assignment references the program (409
 *     mode_locked — the trigger programs_mode_lock enforces the same), and a program with OPEN
 *     assignments (active/paused) cannot be soft-deleted (409 program_in_use)
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { readProgram } from './read.js'
import type { ProgramDto } from './shared.js'
import { maxPlannedWeek, normalizeProgramPatch, PATCH_WRITABLE_FIELDS, resolveLengthWeeks, type ProgramPatch } from './validate.js'

export type UpdateProgramResult =
  | { ok: true; program: ProgramDto }
  | { ok: false; status: 400 | 404 | 409 | 500; error: string }

export async function updateProgram(supabase: SupabaseClient, orgId: string, programId: string, body: unknown): Promise<UpdateProgramResult> {
  if (!body || typeof body !== 'object') return { ok: false, status: 400, error: 'invalid_body' }
  const v = normalizeProgramPatch(pickAllowed(body as Record<string, unknown>, PATCH_WRITABLE_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  const patch: ProgramPatch = { ...v.value }

  // Mode / length / publish rules need the current row (with days).
  if (patch.schedule_mode !== undefined || patch.length_weeks !== undefined || patch.visibility === 'public') {
    const current = await readProgram(supabase, orgId, programId)
    if (!current) return { ok: false, status: 404, error: 'not_found' }

    // Publishing an empty program is a contradiction the client should learn about (spec 2026-08-28 §2.1).
    if (patch.visibility === 'public' && current.days.length === 0) return { ok: false, status: 400, error: 'empty_program' }

    if (patch.schedule_mode !== undefined || patch.length_weeks !== undefined) {
      const nextMode = patch.schedule_mode ?? current.schedule_mode
      if (nextMode !== current.schedule_mode && (current.days.length > 0 || (await countAssignments(supabase, programId)) > 0)) return { ok: false, status: 409, error: 'mode_locked' }
      if (patch.schedule_mode !== undefined && nextMode === current.schedule_mode) delete patch.schedule_mode

      const requestedLength = patch.length_weeks !== undefined ? patch.length_weeks : nextMode === current.schedule_mode ? current.length_weeks : null
      const resolved = resolveLengthWeeks(nextMode, requestedLength)
      if (!resolved.ok) return { ok: false, status: 400, error: resolved.error }
      if (nextMode === 'weekly' && resolved.value !== null && resolved.value < maxPlannedWeek(current.days)) return { ok: false, status: 400, error: 'invalid_length_weeks' }
      patch.length_weeks = resolved.value
      if (patch.schedule_mode !== undefined) {
        // A mode change is only allowed with zero days (checked above): write mode + length together in one UPDATE.
        patch.schedule_mode = nextMode
      }
      if (patch.length_weeks === current.length_weeks && patch.schedule_mode === undefined) delete patch.length_weeks
      if (Object.keys(patch).length === 0) {
        // Nothing effectively changes (e.g. same mode re-sent) — answer the current row.
        return { ok: true, program: current }
      }
    }
  }

  const { data, error } = await supabase
    .from('programs')
    .update(patch)
    .eq('id', programId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .select('id')
    .maybeSingle()
  if (error) {
    console.error('[program] update failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 404, error: 'not_found' }
  const program = await readProgram(supabase, orgId, programId)
  if (!program) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, program }
}

/** Assignments referencing the program — any status (`open = true` → active/paused only). null on error → callers fail closed. */
async function countAssignments(supabase: SupabaseClient, programId: string, open = false): Promise<number> {
  let q = supabase.from('program_assignments').select('id', { count: 'exact', head: true }).eq('program_id', programId)
  if (open) q = q.in('status', ['active', 'paused'])
  const { count, error } = await q
  if (error) {
    console.error('[program] assignment count failed', error.message)
    return Number.MAX_SAFE_INTEGER
  }
  return count ?? 0
}

export type DeleteProgramResult = { ok: true } | { ok: false; status: 404 | 409 | 500; error: string }

/**
 * Soft delete: sets deleted_at, keeps the row + its days (terminal assignments/history reference
 * them). Refused (409 program_in_use) while OPEN assignments exist — someone is following it.
 * An already-deleted id answers 404 like a foreign one.
 */
export async function softDeleteProgram(supabase: SupabaseClient, orgId: string, programId: string): Promise<DeleteProgramResult> {
  if ((await countAssignments(supabase, programId, true)) > 0) return { ok: false, status: 409, error: 'program_in_use' }
  const { data, error } = await supabase
    .from('programs')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', programId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .select('id')
    .maybeSingle()
  if (error) {
    console.error('[program] delete failed', error.message)
    return { ok: false, status: 500, error: 'delete_failed' }
  }
  if (!data) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true }
}
