import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'

/** Mirrors server/ability/catalog.ts. */
export const ABILITY_CATEGORIES = ['strength', 'endurance', 'explosiveness', 'mobility', 'balance', 'coordination', 'body'] as const
export type AbilityCategory = (typeof ABILITY_CATEGORIES)[number]

export interface CatalogText { name: string; instructions: string }

/** The current value of one ability: one number, or one per side. */
export interface CurrentValue {
  value: number | null
  left: number | null
  right: number | null
  measured_on: string | null
  /** measured_on + retest_weeks — null without a value or without an interval. */
  retest_due_on: string | null
}

export interface CatalogEntry {
  key: string
  category: AbilityCategory
  kind: 'intensity' | 'guide' | 'body'
  storage: 'ability' | 'test'
  unit: string
  better: 'higher' | 'lower'
  sided: boolean
  per_exercise: boolean
  is_standard: boolean
  min: number
  max: number
  decimals: number
  retest_weeks: number | null
  video_url: string | null
  /** { "<language>": { name, instructions } } — Swedish is the original. */
  texts: Record<string, CatalogText>
  own: boolean
  /** null when never measured (never zero). */
  current: CurrentValue | null
}

/** Mirrors server/ability/tests.ts. */
export interface TestResult {
  id: string
  ability_key: string
  side: 'left' | 'right' | null
  value: number
  tested_on: string
  note: string | null
  created_at: string
}

export type TestInput = { ability: string; tested_on: string; note?: string | null } & ({ value: number } | { left?: number; right?: number })

/** Mirrors server/ability/questions.ts. */
export type QuestionKind = 'over' | 'under' | 'first_max'
export type QuestionAnswer = 'update' | 'keep' | 'correct' | 'heavy_day' | 'lower' | 'pain' | 'lighter_start' | 'skip'
export interface AbilityQuestion {
  session_id: string
  exercise: { id: string; name: string }
  kind: QuestionKind
  logged: { weight_kg: number; reps: number; set_number: number; position: number }
  planned: { weight_kg: number; reps: number | null } | null
  estimate_kg: number | null
  current_kg: number | null
  suggested_kg: number | null
  streak: number
  /** The answers that may be given, the default first. */
  options: QuestionAnswer[]
  message: string
}
export interface AnswerResult { answer: QuestionAnswer; one_rm_kg: number | null; advice: 'see_care' | null }

/** The text of an ability in the reader's language — else English, else Swedish (the original). */
export function catalogText(entry: Pick<CatalogEntry, 'texts' | 'key'>, language: string): CatalogText {
  const base = language.split('-')[0] ?? language
  return entry.texts[base] ?? entry.texts.en ?? entry.texts.sv ?? { name: entry.key, instructions: '' }
}

/** Every ability described once, with the person's current value. */
export function useAbilityCatalog(orgId: string | undefined) {
  return useQuery({
    queryKey: qk.abilityCatalog(orgId ?? ''),
    queryFn: async () => (await apiJson<{ abilities: CatalogEntry[] }>(`/api/abilities/${orgId}/catalog`)).abilities,
    enabled: !!orgId,
  })
}

/** Every result of one test, newest first. */
export function useAbilityTests(orgId: string | undefined, ability: string | undefined) {
  return useQuery({
    queryKey: qk.abilityTests(orgId ?? '', ability ?? ''),
    queryFn: async () => (await apiJson<{ results: TestResult[] }>(`/api/abilities/${orgId}/tests?ability=${encodeURIComponent(ability ?? '')}`)).results,
    enabled: !!orgId && !!ability,
  })
}

/** After any test or question write: the abilities, the catalog, the tests and the questions (one prefix), and the workouts (they carry the person's numbers). */
function useAbilitiesRefresh(orgId: string) {
  const qc = useQueryClient()
  return () => {
    void qc.invalidateQueries({ queryKey: qk.abilities(orgId) })
    void qc.invalidateQueries({ queryKey: qk.workoutsRoot(orgId) })
  }
}

export function useRecordTest(orgId: string) {
  const refresh = useAbilitiesRefresh(orgId)
  return useMutation({
    mutationFn: (input: TestInput) => apiJson<{ results: TestResult[]; entry: CatalogEntry | null }>(`/api/abilities/${orgId}/tests`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: refresh,
  })
}

/** Remove one result (soft) — and its undo. */
export function useRemoveTest(orgId: string) {
  const refresh = useAbilitiesRefresh(orgId)
  return useMutation({
    mutationFn: (id: string) => apiJson<TestResult>(`/api/abilities/${orgId}/tests/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  })
}
export function useRestoreTest(orgId: string) {
  const refresh = useAbilitiesRefresh(orgId)
  return useMutation({
    mutationFn: (id: string) => apiJson<TestResult>(`/api/abilities/${orgId}/tests/${id}/restore`, { method: 'POST' }),
    onSuccess: refresh,
  })
}

/** The open questions of the last 7 days' sessions (Idag). */
export function useOpenQuestions(orgId: string | undefined) {
  return useQuery({
    queryKey: qk.abilityQuestions(orgId ?? ''),
    queryFn: async () => (await apiJson<{ questions: AbilityQuestion[] }>(`/api/abilities/${orgId}/questions`)).questions,
    enabled: !!orgId,
  })
}

/** The open questions of one completed session. */
export function useSessionQuestions(orgId: string | undefined, sessionId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: qk.sessionQuestions(orgId ?? '', sessionId ?? ''),
    queryFn: async () => (await apiJson<{ questions: AbilityQuestion[] }>(`/api/abilities/${orgId}/sessions/${sessionId}/questions`)).questions,
    enabled: !!orgId && !!sessionId && enabled,
    retry: false,
  })
}

export function useAnswerQuestion(orgId: string) {
  const refresh = useAbilitiesRefresh(orgId)
  return useMutation({
    mutationFn: (p: { sessionId: string; exerciseId: string; answer: QuestionAnswer; value?: number }) =>
      apiJson<AnswerResult>(`/api/abilities/${orgId}/sessions/${p.sessionId}/questions/${p.exerciseId}`, {
        method: 'POST',
        body: JSON.stringify(p.value === undefined ? { answer: p.answer } : { answer: p.answer, value: p.value }),
      }),
    onSuccess: refresh,
  })
}
