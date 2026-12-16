/**
 * Duplicate a program = read the source (days included) and call the SAME create engine with a
 * "(kopia)" name and the days minus their ids. ONE write path per capability: a copy is a create.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { createProgram, type CreateProgramResult } from './create.js'
import { readProgram } from './read.js'
import { copyCover } from '../media/cover.js'
import { PROGRAM_NAME_MAX } from './validate.js'

export const COPY_SUFFIX = ' (kopia)'

export function copyName(name: string): string {
  const max = PROGRAM_NAME_MAX - COPY_SUFFIX.length
  const base = name.length > max ? name.slice(0, max).trimEnd() : name
  return `${base}${COPY_SUFFIX}`
}

export type DuplicateProgramResult = CreateProgramResult | { ok: false; status: 404; error: 'not_found' }

export async function duplicateProgram(supabase: SupabaseClient, orgId: string, actorUserId: string | null, programId: string): Promise<DuplicateProgramResult> {
  const source = await readProgram(supabase, orgId, programId)
  if (!source) return { ok: false, status: 404, error: 'not_found' }
  const r = await createProgram(supabase, orgId, actorUserId, {
    name: copyName(source.name),
    description: source.description,
    translations: source.translations,
    category: source.category,
    schedule_mode: source.schedule_mode,
    length_weeks: source.length_weeks,
    is_template: source.is_template,
    // Days whose workout has since been retired (soft-deleted) are not copied: the day engine only
    // binds LIVE workouts, and a copy is a new plan, not history. Rest markers copy as-is. The
    // source days are already in canonical order, so positions/slots are re-derived identically.
    days: source.days
      .filter((d) => !d.workout?.deleted)
      .map((d) => ({
        workout_id: d.workout_id,
        ...(source.schedule_mode === 'weekly' ? { week_number: d.week_number, weekday: d.weekday } : {}),
        label: d.label,
        notes: d.notes,
        translations: d.translations,
        is_optional: d.is_optional,
      })),
  })
  if (!r.ok) return r
  // Spec D7: the copy gets its own cover object; a failed copy leaves cover null — never fails the duplicate.
  const copied = await copyCover(supabase, { owner: 'program', orgId, fromId: source.id, toId: r.program.id })
  if (!copied) return r
  return { ok: true, program: (await readProgram(supabase, orgId, r.program.id)) ?? r.program }
}
