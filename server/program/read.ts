/**
 * Read side: one program with its ordered days (org-filtered → uniform 404) and the summary list.
 * Every query carries `org_id = :orgId` AND `deleted_at IS NULL` — the route has already bound the
 * id with requireBoundObject (G3); the filter here is the second lock.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  toProgramDto, toProgramSummaryDto, PROGRAM_SUMMARY_SELECT, PROGRAM_WITH_DAYS_SELECT,
  type ProgramDayRecord, type ProgramDto, type ProgramRowRecord, type ProgramSummaryDto,
} from './shared.js'
import { SCHEDULE_MODES, type ScheduleMode } from './validate.js'

export const LIST_LIMIT = 500
const Q_MAX = 80

export interface ProgramFilters {
  q?: string
  mode?: string
}

function likeEscape(s: string): string {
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
  return ((data ?? []) as unknown as Array<ProgramRowRecord & { days: Array<{ count: number }> }>).map(toProgramSummaryDto)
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
  return toProgramDto(data as unknown as ProgramRowRecord & { days: ProgramDayRecord[] })
}
