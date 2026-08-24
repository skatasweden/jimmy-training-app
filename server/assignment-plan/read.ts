/**
 * Plan read side (spec §3 read.ts): batched items per assignment (ONE query + ONE signCovers per
 * request), the PlanDto builder, the skipped-history read, and the v1 day→item resolver. Every
 * query carries org_id — the tenant lock on top of the route-level binds.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { signCovers } from '../media/cover.js'
import type { ScheduleMode } from '../program/validate.js'
import type { AssignmentRowRecord } from '../assignment/shared.js'
import { computePlan, type PlanDto } from './next.js'
import { PLAN_ITEM_SELECT, planItemCovers, toPlanItemDto, type PlanItemDto, type PlanItemRowRecord } from './shared.js'

export const SKIPPED_LIMIT_DEFAULT = 50
export const SKIPPED_LIMIT_MAX = 200

export interface SkippedItemDto extends PlanItemDto {
  assignment_id: string
  program: { id: string; name: string } | null
}

/** All items of the given assignments, position order, covers signed once. null on a DB error. */
export async function readPlanItems(
  supabase: SupabaseClient,
  orgId: string,
  assignmentIds: string[],
): Promise<Map<string, PlanItemDto[]> | null> {
  const out = new Map<string, PlanItemDto[]>()
  const unique = [...new Set(assignmentIds)]
  if (unique.length === 0) return out
  // Page through explicitly: PostgREST caps a single response at max_rows (1000) and a coach
  // list of many assignments can exceed it — a capped read would silently clip tail items and
  // corrupt computePlan's counts. Stable order (position, id) makes the pages non-overlapping.
  const PAGE = 1000
  const rows: PlanItemRowRecord[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase
      .from('assignment_plan_items')
      .select(PLAN_ITEM_SELECT)
      .in('assignment_id', unique)
      .eq('org_id', orgId)
      .order('position', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + PAGE - 1)
    if (error) {
      console.error('[assignment-plan] items read failed', error.message)
      return null
    }
    const page = (data ?? []) as unknown as PlanItemRowRecord[]
    rows.push(...page)
    if (page.length < PAGE) break
  }
  const urls = await signCovers(supabase, planItemCovers(rows))
  for (const row of rows) {
    const list = out.get(row.assignment_id) ?? []
    list.push(toPlanItemDto(row, urls))
    out.set(row.assignment_id, list)
  }
  return out
}

/** One assignment's PlanDto. null on a DB error. */
export async function readPlan(
  supabase: SupabaseClient,
  orgId: string,
  row: Pick<AssignmentRowRecord, 'id' | 'plan_version'>,
  mode: ScheduleMode,
  date: string,
): Promise<PlanDto | null> {
  const items = await readPlanItems(supabase, orgId, [row.id])
  if (!items) return null
  return computePlan(mode, row.plan_version, items.get(row.id) ?? [], date)
}

/** The caller's skipped items across ALL their assignments (any status), newest first (history). */
export async function readSkippedItems(
  supabase: SupabaseClient,
  orgId: string,
  athleteUserId: string,
  limit: number,
): Promise<SkippedItemDto[] | null> {
  const { data, error } = await supabase
    .from('assignment_plan_items')
    .select(`${PLAN_ITEM_SELECT}, assignment:program_assignments!inner(id, athlete_user_id, program:programs(id, name))`)
    .eq('org_id', orgId)
    .eq('status', 'skipped')
    .eq('assignment.athlete_user_id', athleteUserId)
    .order('status_changed_at', { ascending: false })
    .limit(limit)
  if (error) {
    console.error('[assignment-plan] skipped read failed', error.message)
    return null
  }
  type Row = PlanItemRowRecord & { assignment: { id: string; program: { id: string; name: string } | { id: string; name: string }[] | null } | { id: string; program: unknown }[] }
  const rows = (data ?? []) as unknown as Row[]
  const urls = await signCovers(supabase, planItemCovers(rows))
  const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null))
  return rows.map((r) => {
    const a = one(r.assignment) as { id: string; program: { id: string; name: string } | { id: string; name: string }[] | null } | null
    const p = one(a?.program ?? null)
    return { ...toPlanItemDto(r, urls), assignment_id: r.assignment_id, program: p ? { id: p.id, name: p.name } : null }
  })
}

/** v1 import: the first PLANNED item for a template day on an assignment. null = none. */
export async function findPlannedItemForDay(
  supabase: SupabaseClient,
  orgId: string,
  assignmentId: string,
  programDayId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from('assignment_plan_items')
    .select('id')
    .eq('org_id', orgId)
    .eq('assignment_id', assignmentId)
    .eq('program_day_id', programDayId)
    .eq('status', 'planned')
    .order('position', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (error) {
    console.error('[assignment-plan] day resolve failed', error.message)
    return null
  }
  return (data as { id: string } | null)?.id ?? null
}
