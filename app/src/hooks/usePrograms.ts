import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'

/** Mirrors server/program/validate.ts — the two scheduling modes (CLAUDE.md invariant: exactly one per program). */
export const SCHEDULE_MODES = ['sequence', 'weekly'] as const
export type ScheduleMode = (typeof SCHEDULE_MODES)[number]

/** Server caps (server/program/validate.ts) — the UI refuses early with the same numbers. */
export const PROGRAM_LIMITS = {
  nameMax: 120,
  descriptionMax: 4000,
  lengthWeeksMin: 1,
  lengthWeeksMax: 52,
  lengthWeeksDefault: 4,
  daysMax: 400,
  labelMax: 80,
  notesMax: 1000,
} as const

export interface ProgramDay {
  id: string
  workout_id: string | null
  sequence_index: number | null
  week_number: number | null
  weekday: number | null
  slot: number
  label: string | null
  notes: string | null
  is_optional: boolean
  workout: { id: string; name: string; est_duration_min: number | null; exercise_count: number; deleted: boolean } | null
}

export interface Program {
  id: string
  org_id: string
  slug: string
  name: string
  description: string | null
  schedule_mode: ScheduleMode
  length_weeks: number | null
  is_template: boolean
  days: ProgramDay[]
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface ProgramSummary {
  id: string
  org_id: string
  slug: string
  name: string
  description: string | null
  schedule_mode: ScheduleMode
  length_weeks: number | null
  is_template: boolean
  day_count: number
  created_by: string | null
  created_at: string
  updated_at: string
}

/** The client-writable meta (server WRITABLE_FIELDS). */
export interface ProgramInput {
  name: string
  description?: string | null
  schedule_mode?: ScheduleMode
  length_weeks?: number | null
  is_template?: boolean
}
export type ProgramPatch = Partial<ProgramInput>

/** One day as the client sends it (server DAY_WRITABLE_FIELDS). Sequence position = array index; weekly slot = order within the cell. */
export interface ProgramDayInput {
  id?: string
  workout_id: string | null
  week_number?: number
  weekday?: number
  label?: string | null
  notes?: string | null
  is_optional?: boolean
}

export interface ProgramFilters {
  q?: string
  mode?: ScheduleMode | ''
}

function toSearch(filters: ProgramFilters): string {
  const p = new URLSearchParams()
  if (filters.q?.trim()) p.set('q', filters.q.trim())
  if (filters.mode) p.set('mode', filters.mode)
  const s = p.toString()
  return s ? `?${s}` : ''
}

export function usePrograms(orgId: string | undefined, filters: ProgramFilters = {}) {
  const key = { q: filters.q?.trim() || undefined, mode: filters.mode || undefined }
  return useQuery({
    queryKey: qk.programs(orgId ?? '', key),
    queryFn: () => apiJson<ProgramSummary[]>(`/api/programs/${orgId}${toSearch(filters)}`),
    enabled: !!orgId,
    placeholderData: (prev) => prev,
  })
}

export function useProgram(orgId: string | undefined, programId: string | undefined) {
  return useQuery({
    queryKey: qk.program(orgId ?? '', programId ?? ''),
    queryFn: () => apiJson<Program>(`/api/programs/${orgId}/${programId}`),
    enabled: !!orgId && !!programId,
    retry: false,
  })
}

export function useCreateProgram(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: ProgramInput & { days?: ProgramDayInput[] }) => apiJson<Program>(`/api/programs/${orgId}`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (p) => {
      qc.setQueryData(qk.program(orgId, p.id), p)
      void qc.invalidateQueries({ queryKey: qk.programs(orgId) })
    },
  })
}

export function useUpdateProgram(orgId: string, programId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: ProgramPatch) => apiJson<Program>(`/api/programs/${orgId}/${programId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSuccess: (p) => {
      qc.setQueryData(qk.program(orgId, programId), p)
      void qc.invalidateQueries({ queryKey: qk.programs(orgId) })
    },
  })
}

/** The whole day list in ONE atomic call (server RPC). Ids of existing days are kept. */
export function useReplaceProgramDays(orgId: string, programId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (days: ProgramDayInput[]) => apiJson<Program>(`/api/programs/${orgId}/${programId}/days`, { method: 'PUT', body: JSON.stringify({ days }) }),
    onSuccess: (p) => {
      qc.setQueryData(qk.program(orgId, programId), p)
      void qc.invalidateQueries({ queryKey: qk.programs(orgId) })
    },
  })
}

export function useDeleteProgram(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (programId: string) => apiJson<void>(`/api/programs/${orgId}/${programId}`, { method: 'DELETE' }),
    onSuccess: (_v, programId) => {
      qc.removeQueries({ queryKey: qk.program(orgId, programId) })
      void qc.invalidateQueries({ queryKey: qk.programs(orgId) })
    },
  })
}

export function useDuplicateProgram(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (programId: string) => apiJson<Program>(`/api/programs/${orgId}/${programId}/duplicate`, { method: 'POST' }),
    onSuccess: (p) => {
      qc.setQueryData(qk.program(orgId, p.id), p)
      void qc.invalidateQueries({ queryKey: qk.programs(orgId) })
    },
  })
}
