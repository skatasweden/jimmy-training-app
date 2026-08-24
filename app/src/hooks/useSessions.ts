import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import { localToday } from './useAssignments'
import type { ScheduleMode } from './usePrograms'
import type { Prescription, SetTarget } from './useWorkouts'

/** Mirrors server/session/validate.ts. */
export const SESSION_STATUSES = ['in_progress', 'completed', 'abandoned'] as const
export type SessionStatus = (typeof SESSION_STATUSES)[number]
export const OUTCOMES = ['done', 'adjusted', 'skipped'] as const
export type Outcome = (typeof OUTCOMES)[number]
export const SESSION_LIMITS = { athleteNotesMax: 1000, adjustmentNoteMax: 280, setsMax: 50, rpeMin: 1, rpeMax: 10 } as const

/** Mirrors server/session/snapshot.ts. */
export interface SnapshotRow {
  position: number
  workout_exercise_id: string
  exercise_id: string
  exercise: { id: string; name: string; load_type: string; movement_pattern: string }
  superset_group: string | null
  prescription: Prescription
}
export interface Snapshot {
  workout: { id: string; name: string; slug: string; description: string | null; est_duration_min: number | null }
  rows: SnapshotRow[]
  day: { id: string; label: string | null; notes: string | null; sequence_index: number | null; week_number: number | null; weekday: number | null; is_optional: boolean; plan_item_id: string | null; plan_position: number | null } | null
  program: { id: string; name: string; schedule_mode: ScheduleMode } | null
}

export interface SetLog {
  id: string
  exercise_id: string
  workout_exercise_id: string | null
  position: number
  set_number: number
  outcome: Outcome
  reps: number | null
  weight_kg: number | null
  time_s: number | null
  distance_m: number | null
  rpe: number | null
  rir: number | null
  adjustment_note: string | null
  prescribed: SetTarget | null
  logged_at: string
}

export interface SessionSummary { rows_total: number; rows_logged: number; done: number; adjusted: number; skipped: number }

/** The list shape (history, coach). */
export interface SessionListItem {
  id: string
  org_id: string
  athlete_user_id: string
  assignment_id: string | null
  program_day_id: string | null
  plan_item_id: string | null
  workout_id: string | null
  status: SessionStatus
  started_at: string
  completed_at: string | null
  athlete_notes: string | null
  rpe_session: number | null
  corrects_session_id: string | null
  workout: Snapshot['workout']
  day: Snapshot['day']
  program: Snapshot['program']
  summary: SessionSummary
  athlete: { user_id: string; display_name: string }
  created_at: string
  updated_at: string
}

/** The full record. */
export interface Session extends SessionListItem {
  /** Signed URL (1 h) of the live workout's cover — the hero on the session page; null without one. */
  workout_cover_url: string | null
  snapshot: Snapshot
  logs: SetLog[]
}

export interface SessionFilters {
  athlete_user_id?: string
  assignment_id?: string
  status?: SessionStatus | ''
  limit?: string
}

/** One performed set as the athlete adjusted it (numbers or null). */
export interface ActualSetInput {
  reps?: number | null
  weight_kg?: number | null
  time_s?: number | null
  distance_m?: number | null
  rpe?: number | null
  rir?: number | null
}

export interface VerdictInput {
  outcome: Outcome
  sets?: ActualSetInput[]
  adjustment_note?: string | null
}

function toSearch(params: Record<string, string | undefined>): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v)
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** Coach list (any filters) — an athlete calling it gets only their own rows. */
export function useSessions(orgId: string | undefined, filters: SessionFilters = {}) {
  const key = { athlete_user_id: filters.athlete_user_id || undefined, assignment_id: filters.assignment_id || undefined, status: filters.status || undefined, limit: filters.limit || undefined }
  return useQuery({
    queryKey: qk.sessions(orgId ?? '', key),
    queryFn: () => apiJson<SessionListItem[]>(`/api/sessions/${orgId}${toSearch(key)}`),
    enabled: !!orgId,
    placeholderData: (prev) => prev,
  })
}

/** My sessions (history; `status: 'in_progress'` = the resume probe). */
export function useMySessions(orgId: string | undefined, filters: Omit<SessionFilters, 'athlete_user_id' | 'assignment_id'> = {}) {
  const key = { status: filters.status || undefined, limit: filters.limit || undefined }
  return useQuery({
    queryKey: qk.mySessions(orgId ?? '', key),
    queryFn: () => apiJson<SessionListItem[]>(`/api/sessions/${orgId}/mine${toSearch(key)}`),
    enabled: !!orgId,
  })
}

export function useSession(orgId: string | undefined, sessionId: string | undefined) {
  return useQuery({
    queryKey: qk.session(orgId ?? '', sessionId ?? ''),
    queryFn: () => apiJson<Session>(`/api/sessions/${orgId}/${sessionId}`),
    enabled: !!orgId && !!sessionId,
    retry: false,
  })
}

/** Every session query of the org + every assignment query (a completed session may move a cursor). */
function invalidateAll(qc: ReturnType<typeof useQueryClient>, orgId: string) {
  void qc.invalidateQueries({ queryKey: qk.sessionsRoot(orgId) })
  void qc.invalidateQueries({ queryKey: qk.assignmentsRoot(orgId) })
}

export type StartSessionInput = { assignment_id: string; plan_item_id: string } | { workout_id: string }

/** "Starta passet" — a plan item of my assignment, or an ad hoc workout. */
export function useStartSession(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: StartSessionInput) => apiJson<Session>(`/api/sessions/${orgId}`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (s) => {
      qc.setQueryData(qk.session(orgId, s.id), s)
      invalidateAll(qc, orgId)
    },
  })
}

/** Klar / Justera / Hoppade över for ONE exercise row (replaces the row's logs). */
export function useRecordVerdict(orgId: string, sessionId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { position: number; verdict: VerdictInput }) =>
      apiJson<Session>(`/api/sessions/${orgId}/${sessionId}/rows/${p.position}`, { method: 'PUT', body: JSON.stringify(p.verdict) }),
    onSuccess: (s) => {
      qc.setQueryData(qk.session(orgId, sessionId), s)
      void qc.invalidateQueries({ queryKey: qk.mySessions(orgId) })
      void qc.invalidateQueries({ queryKey: qk.sessions(orgId) })
    },
  })
}

/** "Slutför passet" — the atomic complete (+ cursor move when the day is next). */
export function useCompleteSession(orgId: string, sessionId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { athlete_notes?: string | null; rpe_session?: number | null }) =>
      apiJson<Session>(`/api/sessions/${orgId}/${sessionId}/complete?date=${localToday()}`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (s) => {
      qc.setQueryData(qk.session(orgId, sessionId), s)
      invalidateAll(qc, orgId)
    },
  })
}

export function useAbandonSession(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (sessionId: string) => apiJson<Session>(`/api/sessions/${orgId}/${sessionId}/abandon`, { method: 'POST' }),
    onSuccess: (s) => {
      qc.setQueryData(qk.session(orgId, s.id), s)
      invalidateAll(qc, orgId)
    },
  })
}

/** "Rätta" — a new in-progress session pre-filled from a completed one. */
export function useCorrectSession(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (sessionId: string) => apiJson<Session>(`/api/sessions/${orgId}/${sessionId}/correct`, { method: 'POST' }),
    onSuccess: (s) => {
      qc.setQueryData(qk.session(orgId, s.id), s)
      invalidateAll(qc, orgId)
    },
  })
}
