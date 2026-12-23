import { refreshContentNames } from '@/hooks/useContentName'
import { useFocusRefetch } from '@/hooks/useFocusRefetch'
import type { Translations } from '@/lib/content-name'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { apiJson, authFetch, ApiError } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import type { MediaSummary } from '@/lib/media'

/** Mirrors server/program/validate.ts — the two scheduling modes (CLAUDE.md invariant: exactly one per program). */
export const SCHEDULE_MODES = ['sequence', 'weekly'] as const
export type ScheduleMode = (typeof SCHEDULE_MODES)[number]

/** Server caps (server/program/validate.ts) — the UI refuses early with the same numbers. */
export const PROGRAM_LIMITS = {
  nameMax: 120,
  descriptionMax: 4000,
  categoryMax: 40,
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
  /** The label in other languages (`name` = the label). */
  translations?: Translations
  workout: { id: string; name: string; translations?: Translations; est_duration_min: number | null; exercise_count: number; deleted: boolean; cover_url: string | null } | null
}

export interface Program {
  id: string
  org_id: string
  slug: string
  name: string
  description: string | null
  /** The name/description in other languages — `name` is the original (Swedish). Optional: older cached rows lack it. */
  translations?: Translations
  category: string | null
  schedule_mode: ScheduleMode
  length_weeks: number | null
  is_template: boolean
  /** private (default) | public — published through the "Dela offentligt" section, never autosaved. */
  visibility: 'private' | 'public'
  /** The public program this one is your copy of (set when you followed it) — null when you built it yourself. Optional: older cached rows lack it. */
  source_program_id?: string | null
  /** Server-owned (uploaded through PUT …/cover); never part of ProgramInput. */
  cover: MediaSummary | null
  /** Signed URL (1 h) minted by the server at read time — null without a cover. */
  cover_url: string | null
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
  /** The name/description in other languages — `name` is the original (Swedish). Optional: older cached rows lack it. */
  translations?: Translations
  category: string | null
  schedule_mode: ScheduleMode
  length_weeks: number | null
  is_template: boolean
  /** private (default) | public — published through the "Dela offentligt" section, never autosaved. */
  visibility: 'private' | 'public'
  /** The public program this one is your copy of (set when you followed it) — null when you built it yourself. Optional: older cached rows lack it. */
  source_program_id?: string | null
  /** Server-owned (uploaded through PUT …/cover); never part of ProgramInput. */
  cover: MediaSummary | null
  /** Signed URL (1 h) minted by the server at read time — null without a cover. */
  cover_url: string | null
  day_count: number
  created_by: string | null
  created_at: string
  updated_at: string
}

/** The org's categories in use, from an already-loaded list (chips + form suggestions share this shape). */
export function categoriesOf(items: ProgramSummary[]): string[] {
  return Array.from(new Set(items.map((p) => p.category).filter((c): c is string => !!c))).sort((a, b) => a.localeCompare(b, 'sv'))
}

/** Category (when set) · mode · N veckor · N dagar — structural, so the explore DTO shares it. */
/**
 * A category in the reader's language: the common ones are translated in the locale files
 * (programs:categories.<the Swedish word, lower case>); any other is shown as it was written.
 */
export function categoryName(category: string, t: (k: string, o?: Record<string, unknown>) => string): string {
  const key = category.trim().toLocaleLowerCase('sv')
  if (!key || /[.:]/.test(key)) return category
  return t(`categories.${key}`, { defaultValue: category })
}

export function programMeta(p: Pick<ProgramSummary, 'category' | 'schedule_mode' | 'length_weeks' | 'day_count'>, t: (k: string, o?: Record<string, unknown>) => string): string {
  const meta = p.category ? [categoryName(p.category, t)] : []
  meta.push(t(`mode.${p.schedule_mode}`))
  if (p.schedule_mode === 'weekly' && p.length_weeks) meta.push(t('list.weeks', { count: p.length_weeks }))
  meta.push(t('list.days', { count: p.day_count }))
  return meta.join(' · ')
}

/** The client-writable meta (server WRITABLE_FIELDS). */
export interface ProgramInput {
  name: string
  description?: string | null
  category?: string | null
  schedule_mode?: ScheduleMode
  length_weeks?: number | null
  is_template?: boolean
  translations?: Translations
}
/** PATCH may additionally flip visibility — sent ONLY by the explicit "Dela offentligt" section, never by autosave. */
export type ProgramPatch = Partial<ProgramInput> & { visibility?: 'private' | 'public' }

/** One day as the client sends it (server DAY_WRITABLE_FIELDS). Sequence position = array index; weekly slot = order within the cell. */
export interface ProgramDayInput {
  id?: string
  workout_id: string | null
  week_number?: number
  weekday?: number
  label?: string | null
  notes?: string | null
  is_optional?: boolean
  translations?: Translations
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

/** `fresh`: ask the server every time the page opens or is shown again, however new the answer is — the editor, which must not build on days an AI has just replaced. */
export function useProgram(orgId: string | undefined, programId: string | undefined, opts: { fresh?: boolean } = {}) {
  const query = useQuery({
    queryKey: qk.program(orgId ?? '', programId ?? ''),
    queryFn: () => apiJson<Program>(`/api/programs/${orgId}/${programId}`),
    enabled: !!orgId && !!programId,
    retry: false,
    ...(opts.fresh ? { staleTime: 0 } : {}),
  })
  useFocusRefetch(query.refetch, !!opts.fresh && !!orgId && !!programId)
  return query
}

export function useCreateProgram(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: ProgramInput & { days?: ProgramDayInput[] }) => apiJson<Program>(`/api/programs/${orgId}`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (p) => {
      refreshContentNames(orgId)
      qc.setQueryData(qk.program(orgId, p.id), p)
      void qc.invalidateQueries({ queryKey: qk.programs(orgId) })
    },
  })
}

/**
 * Puts what a write answered in the cache — only the part it wrote (`wrote`). The name and the days
 * are saved by two calls that can cross, so an answer may be older than the cache for the other
 * half. A read already on its way may be older too: it is asked again.
 */
function storeWrite(qc: QueryClient, orgId: string, answer: Program, wrote: Partial<Program>) {
  const queryKey = qk.program(orgId, answer.id)
  const reading = qc.isFetching({ queryKey, exact: true }) > 0
  qc.setQueryData<Program>(queryKey, (old) => (old ? { ...old, ...wrote, updated_at: answer.updated_at } : answer))
  if (reading) void qc.invalidateQueries({ queryKey, exact: true })
}

export function useUpdateProgram(orgId: string, programId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: ProgramPatch) => apiJson<Program>(`/api/programs/${orgId}/${programId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSuccess: (p) => {
      refreshContentNames(orgId)
      const { days: _days, ...meta } = p
      storeWrite(qc, orgId, p, meta)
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
      refreshContentNames(orgId)
      storeWrite(qc, orgId, p, { days: p.days })
      void qc.invalidateQueries({ queryKey: qk.programs(orgId) })
    },
  })
}

export function useDeleteProgram(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (programId: string) => apiJson<void>(`/api/programs/${orgId}/${programId}`, { method: 'DELETE' }),
    onSuccess: (_v, programId) => {
      refreshContentNames(orgId)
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
      refreshContentNames(orgId)
      qc.setQueryData(qk.program(orgId, p.id), p)
      void qc.invalidateQueries({ queryKey: qk.programs(orgId) })
    },
  })
}

/** After a cover upload/removal: the detail is authoritative; the list and the athlete's assignments (program summary) refetch. */
function afterProgramCoverChange(qc: QueryClient, orgId: string, programId: string, p: Program) {
  qc.setQueryData(qk.program(orgId, programId), p)
  void qc.invalidateQueries({ queryKey: qk.programs(orgId) })
  void qc.invalidateQueries({ queryKey: qk.assignmentsRoot(orgId) })
}

/** Raw-body upload (PUT bytes) of the ONE cover image — the server sniffs the bytes (G8). */
export function useUploadProgramCover(orgId: string, programId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (file: Blob) => {
      const res = await authFetch(`/api/programs/${orgId}/${programId}/cover`, {
        method: 'PUT',
        body: file,
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
      })
      const body = (await res.json().catch(() => null)) as unknown
      if (!res.ok) {
        const code = body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string' ? (body as { error: string }).error : 'unknown_error'
        throw new ApiError(res.status, code)
      }
      return body as Program
    },
    onSuccess: (p) => afterProgramCoverChange(qc, orgId, programId, p),
  })
}

export function useRemoveProgramCover(orgId: string, programId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => apiJson<Program>(`/api/programs/${orgId}/${programId}/cover`, { method: 'DELETE' }),
    onSuccess: (p) => afterProgramCoverChange(qc, orgId, programId, p),
  })
}
