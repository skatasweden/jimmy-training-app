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
 * Slice 6 extends the mode lock to "or has assignments".
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { readProgram } from './read.js'
import type { ProgramDto } from './shared.js'
import { maxPlannedWeek, normalizeProgramPatch, resolveLengthWeeks, WRITABLE_FIELDS, type ProgramPatch } from './validate.js'

export type UpdateProgramResult =
  | { ok: true; program: ProgramDto }
  | { ok: false; status: 400 | 404 | 409 | 500; error: string }

export async function updateProgram(supabase: SupabaseClient, orgId: string, programId: string, body: unknown): Promise<UpdateProgramResult> {
  if (!body || typeof body !== 'object') return { ok: false, status: 400, error: 'invalid_body' }
  const v = normalizeProgramPatch(pickAllowed(body as Record<string, unknown>, WRITABLE_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  const patch: ProgramPatch = { ...v.value }

  // Mode / length rules need the current row (with days).
  if (patch.schedule_mode !== undefined || patch.length_weeks !== undefined) {
    const current = await readProgram(supabase, orgId, programId)
    if (!current) return { ok: false, status: 404, error: 'not_found' }
    const nextMode = patch.schedule_mode ?? current.schedule_mode
    if (nextMode !== current.schedule_mode && current.days.length > 0) return { ok: false, status: 409, error: 'mode_locked' }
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

export type DeleteProgramResult = { ok: true } | { ok: false; status: 404 | 500; error: string }

/** Soft delete: sets deleted_at, keeps the row + its days (assignments/history may reference them). An already-deleted id answers 404 like a foreign one. */
export async function softDeleteProgram(supabase: SupabaseClient, orgId: string, programId: string): Promise<DeleteProgramResult> {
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
