/**
 * Template sync (spec §2.4, plan DV2): when the coach writes program_days, every ACTIVE or PAUSED
 * assignment's queue follows — for items not yet done/skipped. Decisions are pure TS
 * (computeSyncTarget); plan_apply_items applies each assignment atomically under its
 * plan_version. "Gjort är gjort": finished items are NEVER touched; athlete/coach-added items are
 * never touched; athlete reordering and weekly date-moves survive. An edit never ends the program
 * for a follower (`p_autocomplete: false`): only training or skipping the last workout does.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { dateOfCell } from '../program-schedule/next.js'
import type { ProgramDto } from '../program/shared.js'
import type { PlanItemSource, PlanItemStatus } from './shared.js'

export interface SyncItemRow {
  id: string
  position: number
  status: PlanItemStatus
  source: PlanItemSource
  program_day_id: string | null
  workout_id: string | null
  scheduled_date: string | null
  scheduled_date_overridden: boolean
  is_optional: boolean
  label: string | null
  notes: string | null
}

/** One entry of the full target list handed to plan_apply_items. */
export type SyncEntry =
  | { id: string; position: number; status: 'done' | 'skipped' }
  | { id?: string; position: number; status: 'planned'; program_day_id: string | null; workout_id: string | null; scheduled_date: string | null; is_optional: boolean; label: string | null; notes: string | null; source: PlanItemSource }

/**
 * Pure §2.4: returns the FULL target list (finished rows position-only, planned rows full).
 *  1. template day with a planned item → update fields (weekly date only when not overridden)
 *  2. template day removed → its planned item disappears from the list (deleted)
 *  3. template day with NO item at all → new planned entry directly after the item of the
 *     template's previous day if that item is planned, else at the END (sequence);
 *     weekly: slotted into date order among planned
 *  4. source ≠ 'program' items pass through untouched
 *  5. positions renumbered 1..N over the final order (finished keep their rank — DV1)
 */
export function computeSyncTarget(
  program: Pick<ProgramDto, 'schedule_mode' | 'days'>,
  startDate: string,
  items: SyncItemRow[],
): SyncEntry[] {
  const weekly = program.schedule_mode === 'weekly'
  const templateDays = program.days
  const dayById = new Map(templateDays.map((d) => [d.id, d]))
  const itemByDayId = new Map(items.filter((i) => i.program_day_id).map((i) => [i.program_day_id as string, i]))
  const sorted = [...items].sort((a, b) => a.position - b.position)

  // rule 1 + 2 + 4: walk current order, keep finished + non-program + still-existing program items
  type Slot = { kind: 'existing'; item: SyncItemRow } | { kind: 'new'; dayId: string }
  const slots: Slot[] = []
  for (const item of sorted) {
    if (item.status !== 'planned' || item.source !== 'program') {
      slots.push({ kind: 'existing', item })
      continue
    }
    if (item.program_day_id && dayById.has(item.program_day_id)) slots.push({ kind: 'existing', item })
    // else: dropped (rule 2)
  }

  // rule 3: insert brand-new template days
  const isNew = (dayId: string) => !itemByDayId.has(dayId)
  for (let d = 0; d < templateDays.length; d++) {
    const day = templateDays[d]
    if (!isNew(day.id)) continue
    let insertAt = slots.length // default: the end
    if (weekly) {
      const dayDate = day.week_number !== null && day.weekday !== null ? dateOfCell(startDate, day.week_number, day.weekday) : null
      if (dayDate) {
        const idx = slots.findIndex((s) => {
          if (s.kind !== 'existing' || s.item.status !== 'planned') return false
          return (s.item.scheduled_date ?? '') > dayDate
        })
        if (idx >= 0) insertAt = idx
      }
    } else {
      const prevDay = templateDays[d - 1]
      if (prevDay) {
        const prevItem = itemByDayId.get(prevDay.id)
        if (prevItem && prevItem.status === 'planned') {
          // prevItem may itself be a synthetic entry for a 'new' slot just inserted this pass
          // (two-or-more consecutive brand-new template days) — the anchor lookup must match
          // BOTH slot kinds, keyed the same way itemByDayId was populated below (`new-${dayId}`).
          const keyOf = (s: Slot) => (s.kind === 'existing' ? s.item.id : `new-${s.dayId}`)
          const idx = slots.findIndex((s) => keyOf(s) === prevItem.id)
          if (idx >= 0) insertAt = idx + 1
        }
      } else {
        // first template day: before the first planned program item, else the end
        const idx = slots.findIndex((s) => s.kind === 'existing' && s.item.status === 'planned' && s.item.source === 'program')
        if (idx >= 0) insertAt = idx
      }
    }
    slots.splice(insertAt, 0, { kind: 'new', dayId: day.id })
    itemByDayId.set(day.id, { id: `new-${day.id}`, position: 0, status: 'planned', source: 'program', program_day_id: day.id, workout_id: day.workout_id, scheduled_date: null, scheduled_date_overridden: false, is_optional: day.is_optional, label: day.label, notes: day.notes })
  }

  // rules 1 + 5: emit with updated fields and positions 1..N
  return slots.map((s, i): SyncEntry => {
    const position = i + 1
    if (s.kind === 'new') {
      const day = dayById.get(s.dayId)!
      return {
        position, status: 'planned', program_day_id: day.id, workout_id: day.workout_id,
        scheduled_date: weekly && day.week_number !== null && day.weekday !== null ? dateOfCell(startDate, day.week_number, day.weekday) : null,
        is_optional: day.is_optional, label: day.label, notes: day.notes, source: 'program',
      }
    }
    const item = s.item
    if (item.status !== 'planned') return { id: item.id, position, status: item.status }
    if (item.source !== 'program' || !item.program_day_id || !dayById.has(item.program_day_id)) {
      return { id: item.id, position, status: 'planned', program_day_id: item.program_day_id, workout_id: item.workout_id, scheduled_date: item.scheduled_date, is_optional: item.is_optional, label: item.label, notes: item.notes, source: item.source }
    }
    const day = dayById.get(item.program_day_id)!
    const templateDate = weekly && day.week_number !== null && day.weekday !== null ? dateOfCell(startDate, day.week_number, day.weekday) : null
    return {
      id: item.id, position, status: 'planned', program_day_id: day.id, workout_id: day.workout_id,
      scheduled_date: item.scheduled_date_overridden ? item.scheduled_date : (templateDate ?? item.scheduled_date),
      is_optional: day.is_optional, label: day.label, notes: day.notes, source: 'program',
    }
  })
}

const SYNC_COLUMNS = 'id, position, status, source, program_day_id, workout_id, scheduled_date, scheduled_date_overridden, is_optional, label, notes'

/**
 * Orchestration: every open assignment of the program, ≤3 attempts each on plan_changed.
 * Each attempt reads plan_version FIRST, THEN the items — never the reverse. A concurrent write
 * between the two reads must land on the version side of the race: a stale expected-version is
 * always caught by plan_apply_items' guarded UPDATE (→ plan_changed → retry). Reading items first
 * would let a stale item snapshot slip through under a freshly-read version and silently clobber a
 * concurrent athlete edit — the same version-before-items order the other engines
 * (reorder.ts/add.ts/remove.ts) already use via readAssignmentRow-then-items.
 */
export async function syncPlansForProgram(supabase: SupabaseClient, orgId: string, programId: string, program: Pick<ProgramDto, 'schedule_mode' | 'days'>): Promise<boolean> {
  const { data, error } = await supabase
    .from('program_assignments')
    .select('id, start_date, plan_version')
    .eq('org_id', orgId)
    .eq('program_id', programId)
    .in('status', ['active', 'paused'])
  if (error) {
    console.error('[assignment-plan] sync assignments read failed', error.message)
    return false
  }
  for (const a of (data ?? []) as Array<{ id: string; start_date: string; plan_version: number }>) {
    let done = false
    for (let attempt = 0; attempt < 3 && !done; attempt++) {
      const version = await supabase.from('program_assignments').select('plan_version').eq('id', a.id).eq('org_id', orgId).single()
      if (version.error) {
        console.error('[assignment-plan] sync version read failed', version.error.message)
        return false
      }
      const expectedVersion = (version.data as { plan_version: number }).plan_version
      const read = await supabase
        .from('assignment_plan_items')
        .select(SYNC_COLUMNS)
        .eq('assignment_id', a.id)
        .eq('org_id', orgId)
        .order('position', { ascending: true })
      if (read.error) {
        console.error('[assignment-plan] sync items read failed', read.error.message)
        return false
      }
      const target = computeSyncTarget(program, a.start_date, (read.data ?? []) as unknown as SyncItemRow[])
      const applied = await supabase.rpc('plan_apply_items', {
        p_assignment_id: a.id, p_org_id: orgId,
        p_expected_version: expectedVersion,
        p_items: target,
        p_autocomplete: false,
      })
      if (applied.error) {
        if (applied.error.message.includes('plan_changed')) continue // raced — reread and retry
        console.error('[assignment-plan] sync apply failed', applied.error.message)
        return false
      }
      if (applied.data === false) return false // assignment row gone between the read and the RPC
      done = true
    }
    if (!done) return false
  }
  return true
}
