/**
 * Read side: one program with its ordered days (org-filtered → uniform 404) and the summary list.
 * Every query carries `org_id = :orgId` AND `deleted_at IS NULL` — the route has already bound the
 * id with requireBoundObject (G3); the filter here is the second lock.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { signCovers } from '../media/cover.js'
import {
  programCovers, toProgramDto, toProgramSummaryDto, PROGRAM_SUMMARY_SELECT, PROGRAM_WITH_DAYS_SELECT,
  type ProgramDayRecord, type ProgramDto, type ProgramRowRecord, type ProgramSummaryDto,
} from './shared.js'
import { SCHEDULE_MODES, type ScheduleMode } from './validate.js'

export const LIST_LIMIT = 500
const Q_MAX = 80

export interface ProgramFilters {
  q?: string
  mode?: string
}

/** PostgREST-safe LIKE escaping — shared with the explore engine (server/explore/read.ts). */
export function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (ch) => `\\${ch}`).replace(/[,()]/g, ' ')
}

/** null on a DB error (route answers 500). An unknown `mode` filter matches nothing on purpose (never silently "all"). */
export async function listPrograms(supabase: SupabaseClient, orgId: string, filters: ProgramFilters): Promise<ProgramSummaryDto[] | null> {
  let query = supabase.from('programs').select(PROGRAM_SUMMARY_SELECT).eq('org_id', orgId).is('deleted_at', null)
  const q = (filters.q ?? '').trim().slice(0, Q_MAX)
  if (q) {
    const pattern = `%${likeEscape(q)}%`
    query = query.or(`name.ilike.${pattern},slug.ilike.${pattern}`)
  }
  const mode = (filters.mode ?? '').trim()
  if (mode) {
    if (!(SCHEDULE_MODES as readonly string[]).includes(mode)) return []
    query = query.eq('schedule_mode', mode as ScheduleMode)
  }
  const { data, error } = await query.order('name').limit(LIST_LIMIT)
  if (error) {
    console.error('[program] list failed', error.message)
    return null
  }
  const rows = (data ?? []) as unknown as Array<ProgramRowRecord & { days: Array<{ count: number }> }>
  const urls = await signCovers(supabase, rows.map((r) => r.cover))
  return rows.map((r) => toProgramSummaryDto(r, urls))
}

/** The live program inside `orgId` with days, or null (missing / foreign / soft-deleted are indistinguishable). */
export async function readProgram(supabase: SupabaseClient, orgId: string, programId: string): Promise<ProgramDto | null> {
  const { data, error } = await supabase
    .from('programs')
    .select(PROGRAM_WITH_DAYS_SELECT)
    .eq('id', programId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) {
    console.error('[program] read failed', error.message)
    return null
  }
  if (!data) return null
  const row = data as unknown as ProgramRowRecord & { days: ProgramDayRecord[] }
  return toProgramDto(row, await signCovers(supabase, programCovers(row)))
}

/**
 * Batched read for the assignment engine (slice 6): the programs of `ids` inside `orgId` WITH
 * their ordered days, keyed by id. Soft-deleted programs are INCLUDED (`deleted_at` on the DTO
 * caller side via `deleted`) so a terminal assignment's history still renders; the org filter is
 * the tenant lock. Empty input → empty map; a DB error → null.
 */
export async function readProgramsWithDays(supabase: SupabaseClient, orgId: string, ids: string[]): Promise<Map<string, ProgramDto & { deleted: boolean }> | null> {
  const unique = [...new Set(ids)]
  const out = new Map<string, ProgramDto & { deleted: boolean }>()
  if (unique.length === 0) return out
  const { data, error } = await supabase
    .from('programs')
    .select(PROGRAM_WITH_DAYS_SELECT)
    .eq('org_id', orgId)
    .in('id', unique)
  if (error) {
    console.error('[program] batch read failed', error.message)
    return null
  }
  const rows = (data ?? []) as unknown as Array<ProgramRowRecord & { days: ProgramDayRecord[] }>
  const urls = await signCovers(supabase, rows.flatMap(programCovers))
  for (const row of rows) {
    out.set(row.id, { ...toProgramDto(row, urls), deleted: !!row.deleted_at })
  }
  return out
}
