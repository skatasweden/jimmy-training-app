/**
 * Read side: the coach list (every assignment in the org, filterable), "mine" (the caller's open
 * assignments — the athlete's Today page) and one assignment with the plan (days). Every query
 * carries `org_id = :orgId` (tenant lock); the athlete boundary (G6) is applied here for the list
 * (own rows only) and by requireBoundOwnedObject for the id routes. The schedule is computed by
 * server/program-schedule/next.ts from ONE batched program read per request.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { computePlan } from '../assignment-plan/next.js'
import { readPlanItems } from '../assignment-plan/read.js'
import { computeSchedule, todayIso } from '../program-schedule/next.js'
import { readProgramsWithDays } from '../program/read.js'
import type { ProgramDto } from '../program/shared.js'
import { ASSIGNMENT_COLUMNS, toAssignmentDto, type AssignmentDto, type AssignmentProgramSummary, type AssignmentRowRecord } from './shared.js'
import { OPEN_STATUSES, type AssignmentStatus } from './validate.js'

export const LIST_LIMIT = 500

export interface ListFilters {
  athleteUserId?: string
  programId?: string
  statuses?: AssignmentStatus[] | null
  date?: string | null
}

type ProgramMap = Map<string, ProgramDto & { deleted: boolean }>

function summaryOf(p: (ProgramDto & { deleted: boolean }) | undefined): AssignmentProgramSummary | null {
  if (!p) return null
  return { id: p.id, name: p.name, slug: p.slug, schedule_mode: p.schedule_mode, length_weeks: p.length_weeks, deleted: p.deleted, cover_url: p.cover_url }
}

async function displayNames(supabase: SupabaseClient, userIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const unique = [...new Set(userIds)]
  if (unique.length === 0) return out
  const { data } = await supabase.from('user_profiles').select('id, display_name').in('id', unique)
  for (const p of data ?? []) out.set(p.id as string, (p.display_name as string | null) ?? '')
  return out
}

/** Decorate rows: program summary + plan + derived schedule/cursor + display name, all batched. */
async function decorate(supabase: SupabaseClient, orgId: string, rows: AssignmentRowRecord[], date: string, withDays: boolean): Promise<AssignmentDto[] | null> {
  const programs: ProgramMap | null = await readProgramsWithDays(supabase, orgId, rows.map((r) => r.program_id))
  if (!programs) return null
  const names = await displayNames(supabase, rows.map((r) => r.athlete_user_id))
  const itemsByAssignment = await readPlanItems(supabase, orgId, rows.map((r) => r.id))
  if (!itemsByAssignment) return null
  return rows.map((row) => {
    const p = programs.get(row.program_id)
    const plan = p ? computePlan(p.schedule_mode, row.plan_version, itemsByAssignment.get(row.id) ?? [], date) : null
    // /api/v1 freeze: cursor + schedule are DERIVED from the plan (docs/EXTERNAL-API.md).
    const derivedCursor = plan && p?.schedule_mode === 'sequence' ? plan.done_count : 0
    const schedule = p ? computeSchedule(p, { start_date: row.start_date, cursor_sequence_index: derivedCursor }, date) : null
    return toAssignmentDto(row, { program: summaryOf(p), displayName: names.get(row.athlete_user_id) ?? '', schedule, plan, derivedCursor, days: withDays ? (p?.days ?? []) : undefined })
  })
}

/**
 * The org's assignments (coach) or — when `selfUserId` is given — only that user's rows. Ordered:
 * open first, newest first. `date` = the caller's local day for the schedule.
 */
export async function listAssignments(supabase: SupabaseClient, orgId: string, filters: ListFilters, selfUserId: string | null): Promise<AssignmentDto[] | null> {
  let query = supabase.from('program_assignments').select(ASSIGNMENT_COLUMNS).eq('org_id', orgId)
  const athlete = selfUserId ?? filters.athleteUserId
  if (athlete) query = query.eq('athlete_user_id', athlete)
  if (filters.programId) query = query.eq('program_id', filters.programId)
  if (filters.statuses && filters.statuses.length > 0) query = query.in('status', filters.statuses)
  const { data, error } = await query.order('created_at', { ascending: false }).limit(LIST_LIMIT)
  if (error) {
    console.error('[assignment] list failed', error.message)
    return null
  }
  const rows = (data ?? []) as unknown as AssignmentRowRecord[]
  // open first (stable within groups)
  const openSet = new Set<string>(OPEN_STATUSES)
  rows.sort((a, b) => Number(openSet.has(b.status)) - Number(openSet.has(a.status)))
  return decorate(supabase, orgId, rows, filters.date ?? todayIso(), false)
}

/** The caller's OPEN assignments in the org — the Today page. */
export async function listMyAssignments(supabase: SupabaseClient, orgId: string, userId: string, date: string | null): Promise<AssignmentDto[] | null> {
  return listAssignments(supabase, orgId, { statuses: [...OPEN_STATUSES], date }, userId)
}

/** The raw row inside `orgId` (any status), or null. Used by the mutation engines after the route bound the id. */
export async function readAssignmentRow(supabase: SupabaseClient, orgId: string, assignmentId: string): Promise<AssignmentRowRecord | null> {
  const { data, error } = await supabase.from('program_assignments').select(ASSIGNMENT_COLUMNS).eq('id', assignmentId).eq('org_id', orgId).maybeSingle()
  if (error) {
    console.error('[assignment] read failed', error.message)
    return null
  }
  return (data as unknown as AssignmentRowRecord | null) ?? null
}

/** One assignment with program summary, schedule AND the program's days (the plan view). */
export async function readAssignment(supabase: SupabaseClient, orgId: string, assignmentId: string, date: string | null): Promise<AssignmentDto | null> {
  const row = await readAssignmentRow(supabase, orgId, assignmentId)
  if (!row) return null
  const list = await decorate(supabase, orgId, [row], date ?? todayIso(), true)
  return list?.[0] ?? null
}
