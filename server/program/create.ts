/**
 * Create a program — THE engine every write path uses (in-app now, duplicate, /api/v1 later).
 * Validation + slug in TS; org_id/created_by are set here, never from the body (G5). Optional
 * `days` go through the SAME day engine (days.ts) after the program row exists; if the days fail
 * validation the program is not created at all (days are validated + bound BEFORE the insert).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { slugify, slugSuffix, SLUG_MAX } from '../lib/slug.js'
import { PROGRAM_COLUMNS, toProgramDto, type ProgramDto, type ProgramRowRecord } from './shared.js'
import { normalizeDays, normalizeProgramInput, WRITABLE_FIELDS } from './validate.js'
import { assertLiveOrgWorkouts, replaceProgramDays } from './days.js'

const UNIQUE_VIOLATION = '23505'

export type CreateProgramResult =
  | { ok: true; program: ProgramDto }
  | { ok: false; status: 400 | 500; error: string }

export async function createProgram(
  supabase: SupabaseClient,
  orgId: string,
  actorUserId: string | null,
  body: unknown,
): Promise<CreateProgramResult> {
  if (!body || typeof body !== 'object') return { ok: false, status: 400, error: 'invalid_body' }
  const b = body as Record<string, unknown>
  const v = normalizeProgramInput(pickAllowed(b, WRITABLE_FIELDS))
  if (!v.ok) return { ok: false, status: 400, error: v.error }

  // Days are optional on create; validate + bind them BEFORE inserting the program so a bad
  // payload never leaves an empty program behind. Client ids are refused (nothing exists yet).
  const daysBody = b.days === undefined || b.days === null ? [] : b.days
  const days = normalizeDays(v.value.schedule_mode, v.value.length_weeks, daysBody)
  if (!days.ok) return { ok: false, status: 400, error: days.error }
  if (days.value.some((d) => d.id)) return { ok: false, status: 400, error: 'invalid_day_id' }
  if (!(await assertLiveOrgWorkouts(supabase, orgId, days.value.flatMap((d) => (d.workout_id ? [d.workout_id] : []))))) return { ok: false, status: 400, error: 'invalid_workout' }

  const base = slugify(v.value.name, 'program')
  let created: ProgramRowRecord | null = null
  for (let attempt = 0; attempt < 4 && !created; attempt++) {
    const slug = attempt === 0 ? base : `${base.slice(0, SLUG_MAX - 5)}-${slugSuffix()}`
    const { data, error } = await supabase
      .from('programs')
      .insert({ ...v.value, slug, org_id: orgId, created_by: actorUserId })
      .select(PROGRAM_COLUMNS)
      .single()
    if (!error && data) created = data as unknown as ProgramRowRecord
    else if (error && error.code !== UNIQUE_VIOLATION) {
      console.error('[program] create failed', error.message)
      return { ok: false, status: 500, error: 'create_failed' }
    }
  }
  if (!created) return { ok: false, status: 500, error: 'slug_conflict' }
  if (days.value.length === 0) return { ok: true, program: toProgramDto({ ...created, days: [] }) }

  const r = await replaceProgramDays(supabase, orgId, created.id, daysBody, {
    allowIds: false,
    mode: { schedule_mode: created.schedule_mode, length_weeks: created.length_weeks },
  })
  if (!r.ok) {
    // Validation already passed above, so this is a DB failure: do not leave a half-made program.
    await supabase.from('programs').delete().eq('id', created.id).eq('org_id', orgId)
    return { ok: false, status: r.status === 404 ? 500 : r.status, error: r.error }
  }
  return { ok: true, program: r.program }
}
