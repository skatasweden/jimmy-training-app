import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import type { ScheduleMode } from './usePrograms'

/** Mirrors server/assignment/validate.ts. */
export const ASSIGNMENT_STATUSES = ['active', 'paused', 'completed', 'cancelled'] as const
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number]
export const TRANSITIONS = ['pause', 'resume', 'complete', 'cancel'] as const
export type Transition = (typeof TRANSITIONS)[number]
export const ASSIGNMENT_LIMITS = { notesMax: 1000 } as const

/** Mirrors server/assignment-plan/shared.ts + next.ts — computed by the server, never here. */
export type PlanItemStatus = 'planned' | 'done' | 'skipped'
export type PlanItemSource = 'program' | 'athlete' | 'coach'
export interface PlanItem {
  id: string
  position: number
  status: PlanItemStatus
  source: PlanItemSource
  program_day_id: string | null
  workout: { id: string; name: string; est_duration_min: number | null; exercise_count: number; deleted: boolean; cover_url: string | null } | null
  label: string | null
  notes: string | null
  is_optional: boolean
  scheduled_date: string | null
  scheduled_date_overridden: boolean
  skip_note: string | null
  session_id: string | null
  status_changed_at: string | null
}
export interface Plan {
  mode: ScheduleMode
  phase: 'upcoming' | 'active' | 'ended'
  plan_version: number
  next: PlanItem | null
  today: PlanItem[]
  upcoming: PlanItem[]
  optional: PlanItem[]
  /** The bonus items to offer now (weekly: this week's; sequence: all) — server-computed. */
  optional_now: PlanItem[]
  finished: PlanItem[]
  done_count: number
  skipped_count: number
  total_required: number
  next_date: string | null
}
/** Mirrors server/assignment-plan/read.ts SkippedItemDto (history rows). */
export interface SkippedItem extends PlanItem {
  assignment_id: string
  program: { id: string; name: string } | null
}

export interface Assignment {
  id: string
  org_id: string
  program_id: string
  athlete_user_id: string
  assigned_by: string | null
  status: AssignmentStatus
  start_date: string
  notes: string | null
  ended_at: string | null
  created_at: string
  updated_at: string
  program: { id: string; name: string; slug: string; schedule_mode: ScheduleMode; length_weeks: number | null; deleted: boolean; cover_url: string | null } | null
  athlete: { user_id: string; display_name: string }
  plan_version: number
  plan: Plan | null
  /** When the current pause began; null unless it is paused. */
  paused_at?: string | null
  /** On the answer of follow / resume: the programs that were paused to make room (one program at a time). */
  paused_assignments?: PausedAssignment[]
  /** On the answer of cancel / complete: a session of the program that is still in progress. */
  open_session_id?: string | null
}
export interface PausedAssignment { id: string; program_id: string; program_name: string }

export interface AssignmentFilters {
  athlete_user_id?: string
  program_id?: string
  status?: AssignmentStatus | 'open' | ''
}

/** The client's LOCAL calendar day as YYYY-MM-DD — what "today" means for the athlete (server ?date=). */
export function localToday(now: Date = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function toSearch(params: Record<string, string | undefined>): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v)
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** Coach list (any filters) — an athlete calling it gets only their own rows. */
export function useAssignments(orgId: string | undefined, filters: AssignmentFilters = {}) {
  const date = localToday()
  const key = { athlete_user_id: filters.athlete_user_id || undefined, program_id: filters.program_id || undefined, status: filters.status || undefined, date }
  return useQuery({
    queryKey: qk.assignments(orgId ?? '', key),
    queryFn: () => apiJson<Assignment[]>(`/api/assignments/${orgId}${toSearch(key)}`),
    enabled: !!orgId,
    placeholderData: (prev) => prev,
  })
}

/** My open assignments with today's schedule (the Today page). */
export function useMyAssignments(orgId: string | undefined) {
  const date = localToday()
  return useQuery({
    queryKey: qk.myAssignments(orgId ?? '', date),
    queryFn: () => apiJson<Assignment[]>(`/api/assignments/${orgId}/mine?date=${date}`),
    enabled: !!orgId,
  })
}

export function useAssignment(orgId: string | undefined, assignmentId: string | undefined) {
  const date = localToday()
  return useQuery({
    queryKey: qk.assignment(orgId ?? '', assignmentId ?? ''),
    queryFn: () => apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}?date=${date}`),
    enabled: !!orgId && !!assignmentId,
    retry: false,
  })
}

/**
 * Every assignment query of the org (list, mine, one) — the schedule of ONE row changes what the others show.
 * A follow, a resume and a stop wait for it (`return`): until then "Följ" would stand there again.
 */
function invalidateAll(qc: ReturnType<typeof useQueryClient>, orgId: string) {
  return qc.invalidateQueries({ queryKey: qk.assignmentsRoot(orgId) })
}

export interface CreateAssignmentInput {
  program_id: string
  athlete_user_id: string
  start_date?: string
  notes?: string | null
}

/** Coach assigns a program to a member. */
export function useCreateAssignment(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: CreateAssignmentInput) => apiJson<Assignment>(`/api/assignments/${orgId}?date=${localToday()}`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (a) => {
      qc.setQueryData(qk.assignment(orgId, a.id), a)
      void invalidateAll(qc, orgId)
    },
  })
}

/** Follow a program of your own space. The server picks the start day and pauses the program that was active. */
export function useSelfAssign(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { program_id: string }) => apiJson<Assignment>(`/api/assignments/${orgId}/self?date=${localToday()}`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (a) => {
      qc.setQueryData(qk.assignment(orgId, a.id), a)
      return invalidateAll(qc, orgId)
    },
  })
}

export function useUpdateAssignment(orgId: string, assignmentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: { start_date?: string; notes?: string | null }) => apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}?date=${localToday()}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSuccess: (a) => {
      qc.setQueryData(qk.assignment(orgId, assignmentId), a)
      void invalidateAll(qc, orgId)
    },
  })
}

/** pause / resume / complete / cancel — the server's status machine decides. */
export function useAssignmentTransition(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { assignmentId: string; transition: Transition }) => apiJson<Assignment>(`/api/assignments/${orgId}/${p.assignmentId}/${p.transition}?date=${localToday()}`, { method: 'POST' }),
    onSuccess: (a) => {
      qc.setQueryData(qk.assignment(orgId, a.id), a)
      return invalidateAll(qc, orgId)
    },
  })
}
