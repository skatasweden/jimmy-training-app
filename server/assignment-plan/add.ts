/**
 * Add any live org workout to the queue (spec §3 add.ts) — how "do my favourite as part of the
 * plan" works without special-casing favourites. source records who added it (athlete | coach).
 * Insert position: directly after after_item_id, else at the end. Applied through plan_apply_items
 * (full-list upsert) with one automatic retry on a raced plan_changed.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAssignment, readAssignmentRow } from '../assignment/read.js'
import { readProgramsWithDays } from '../program/read.js'
import { insertAt, mergeOrder } from './order.js'
import type { PlanMutationResult } from './finish.js'

interface FullRow { id: string; position: number; status: 'planned' | 'done' | 'skipped'; program_day_id: string | null; workout_id: string | null; scheduled_date: string | null; is_optional: boolean; label: string | null; notes: string | null; source: string }

const NEW_ID = 'new' // sentinel inside the ordered id list; the payload row for it has no "id"

export async function addPlanItem(
  supabase: SupabaseClient,
  orgId: string,
  assignmentId: string,
  workoutId: string,
  afterItemId: string | null,
  source: 'athlete' | 'coach',
  date: string | null,
): Promise<PlanMutationResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await readAssignmentRow(supabase, orgId, assignmentId)
    if (!row) return { ok: false, status: 404, error: 'not_found' }
    if (row.status !== 'active') return { ok: false, status: 409, error: 'not_active' }

    // G3: a live workout of THIS org (same bind the day engine uses).
    const w = await supabase.from('workouts').select('id').eq('id', workoutId).eq('org_id', orgId).is('deleted_at', null).maybeSingle()
    if (w.error) {
      console.error('[assignment-plan] add workout bind failed', w.error.message)
      return { ok: false, status: 500, error: 'update_failed' }
    }
    if (!w.data) return { ok: false, status: 400, error: 'invalid_workout' }

    const programs = await readProgramsWithDays(supabase, orgId, [row.program_id])
    const program = programs?.get(row.program_id)
    if (!programs) return { ok: false, status: 500, error: 'update_failed' }
    if (!program) return { ok: false, status: 404, error: 'not_found' }
    const isWeekly = program.schedule_mode === 'weekly'

    const read = await supabase
      .from('assignment_plan_items')
      .select('id, position, status, program_day_id, workout_id, scheduled_date, is_optional, label, notes, source')
      .eq('assignment_id', assignmentId).eq('org_id', orgId)
      .order('position', { ascending: true })
    if (read.error) {
      console.error('[assignment-plan] add items read failed', read.error.message)
      return { ok: false, status: 500, error: 'update_failed' }
    }
    const items = (read.data ?? []) as unknown as FullRow[]
    // a body-carried reference id: foreign/unknown → 400 (not the uniform path-bind 404 — the
    // assignment bind already owns that; this is an invalid REQUEST, same as invalid_workout).
    if (afterItemId && !items.some((i) => i.id === afterItemId)) return { ok: false, status: 400, error: 'invalid_item' }

    // weekly items need a date (shape guard): inherit the anchor's date, else today/next date, else the request day.
    const anchor = afterItemId ? items.find((i) => i.id === afterItemId) : null
    // the workout of a finished item, right after it = that item put back: it keeps its label, note and optional
    const again = anchor && anchor.status !== 'planned' && anchor.workout_id === workoutId ? anchor : null
    const newDate = isWeekly ? (anchor?.scheduled_date ?? date ?? new Date().toISOString().slice(0, 10)) : null

    const currentOrder = mergeOrder(items, items.filter((i) => i.status === 'planned').map((i) => i.id)) as string[]
    const order = insertAt(currentOrder, NEW_ID, afterItemId)
    const byId = new Map(items.map((i) => [i.id, i]))
    const payload = order.map((id, i) => {
      if (id === NEW_ID) {
        return { position: i + 1, status: 'planned', program_day_id: null, workout_id: workoutId, scheduled_date: newDate, is_optional: again?.is_optional ?? false, label: again?.label ?? null, notes: again?.notes ?? null, source }
      }
      const it = byId.get(id) as FullRow
      return it.status === 'planned'
        ? { id, position: i + 1, status: 'planned', program_day_id: it.program_day_id, workout_id: it.workout_id, scheduled_date: it.scheduled_date, is_optional: it.is_optional, label: it.label, notes: it.notes, source: it.source }
        : { id, position: i + 1, status: it.status }
    })
    const applied = await supabase.rpc('plan_apply_items', { p_assignment_id: assignmentId, p_org_id: orgId, p_expected_version: row.plan_version, p_items: payload })
    if (applied.error) {
      if (applied.error.message.includes('plan_changed') && attempt === 0) continue // raced — reread once
      if (applied.error.message.includes('plan_changed')) return { ok: false, status: 409, error: 'plan_changed' }
      console.error('[assignment-plan] add failed', applied.error.message)
      return { ok: false, status: 500, error: 'update_failed' }
    }
    if (applied.data === false) return { ok: false, status: 404, error: 'not_found' } // assignment row gone between the read above and the RPC
    const dto = await readAssignment(supabase, orgId, assignmentId, date)
    if (!dto) return { ok: false, status: 404, error: 'not_found' }
    return { ok: true, assignment: dto }
  }
  return { ok: false, status: 409, error: 'plan_changed' }
}
