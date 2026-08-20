import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import type { ProgramDay, ScheduleMode } from './usePrograms'

/** Mirrors server/assignment/validate.ts. */
export const ASSIGNMENT_STATUSES = ['active', 'paused', 'completed', 'cancelled'] as const
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number]
export const TRANSITIONS = ['pause', 'resume', 'complete', 'cancel'] as const
export type Transition = (typeof TRANSITIONS)[number]
export const ASSIGNMENT_LIMITS = { notesMax: 1000 } as const

/** Mirrors server/program-schedule/next.ts ScheduleDto — computed by the server, never here. */
export interface Schedule {
  mode: ScheduleMode
  phase: 'upcoming' | 'active' | 'ended'
  next: ProgramDay | null
  next_date: string | null
  today: ProgramDay[]
  progress: { done: number; total: number }
  week: number | null
  weekday: number | null
  cursor: number | null
}

export interface Assignment {
  id: string
  org_id: string
  program_id: string
  athlete_user_id: string
  assigned_by: string | null
  status: AssignmentStatus
  start_date: string
  cursor_sequence_index: number
  notes: string | null
  ended_at: string | null
  created_at: string
  updated_at: string
  program: { id: string; name: string; slug: string; schedule_mode: ScheduleMode; length_weeks: number | null; deleted: boolean; cover_url: string | null } | null
  athlete: { user_id: string; display_name: string }
  schedule: Schedule | null
  /** Single read only. */
  days?: ProgramDay[]
}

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

/** Every assignment query of the org (list, mine, one) — the schedule of ONE row changes what the others show. */
function invalidateAll(qc: ReturnType<typeof useQueryClient>, orgId: string) {
  void qc.invalidateQueries({ queryKey: qk.assignmentsRoot(orgId) })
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
      invalidateAll(qc, orgId)
    },
  })
}

/** Any member follows a program themselves ("Följ program"). */
export function useSelfAssign(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { program_id: string; start_date?: string }) => apiJson<Assignment>(`/api/assignments/${orgId}/self?date=${localToday()}`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (a) => {
      qc.setQueryData(qk.assignment(orgId, a.id), a)
      invalidateAll(qc, orgId)
    },
  })
}

export function useUpdateAssignment(orgId: string, assignmentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: { start_date?: string; notes?: string | null }) => apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}?date=${localToday()}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSuccess: (a) => {
      qc.setQueryData(qk.assignment(orgId, assignmentId), a)
      invalidateAll(qc, orgId)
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
      invalidateAll(qc, orgId)
    },
  })
}

/** Sequence programs: mark the CURRENT next day done (the ONE cursor writer; slice 7 sessions call the same engine). */
export function useAdvanceAssignment(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { assignmentId: string; programDayId: string }) => apiJson<Assignment>(`/api/assignments/${orgId}/${p.assignmentId}/advance?date=${localToday()}`, { method: 'POST', body: JSON.stringify({ program_day_id: p.programDayId }) }),
    onSuccess: (a) => {
      qc.setQueryData(qk.assignment(orgId, a.id), a)
      invalidateAll(qc, orgId)
    },
  })
}
