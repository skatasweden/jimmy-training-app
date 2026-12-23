import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import { localToday, type Assignment, type Plan, type PlanItem, type SkippedItem } from './useAssignments'

/**
 * The plan-queue hooks (spec §4.5). Every mutation answers the fresh Assignment (plan embedded);
 * caches are primed from it and the assignment root is invalidated (Idag reads the embedded
 * plan from /mine, the plan pages read qk.plan). Reorder is optimistic with a hard rule: after a
 * 409 the list must equal the server's order (snapshot rollback + refetch, calm inline sentence).
 */

/** The full planned id list in display order — EXACTLY what POST …/reorder expects. */
export function plannedIds(plan: Plan): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const i of [plan.next, ...plan.upcoming, ...plan.optional]) {
    if (i && !seen.has(i.id)) { seen.add(i.id); out.push(i.id) }
  }
  return out
}

function primeAndInvalidate(qc: QueryClient, orgId: string, assignmentId: string, a: Assignment) {
  qc.setQueryData(qk.assignment(orgId, assignmentId), a)
  if (a.plan) qc.setQueryData(qk.plan(orgId, assignmentId), a.plan)
  void qc.invalidateQueries({ queryKey: qk.assignmentsRoot(orgId) })
}

export function usePlan(orgId: string | undefined, assignmentId: string | undefined) {
  return useQuery({
    queryKey: qk.plan(orgId ?? '', assignmentId ?? ''),
    queryFn: () => apiJson<Plan>(`/api/assignments/${orgId}/${assignmentId}/plan?date=${localToday()}`),
    enabled: !!orgId && !!assignmentId,
  })
}

export function useSkipPlanItem(orgId: string, assignmentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { itemId: string; reason?: string | null }) =>
      apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}/plan/items/${p.itemId}/skip?date=${localToday()}`, { method: 'POST', body: JSON.stringify({ reason: p.reason ?? null }) }),
    onSuccess: (a) => primeAndInvalidate(qc, orgId, assignmentId, a),
  })
}

/** "Gjort utanför appen" / rest marker "Klar" — done WITHOUT a session, by design. */
export function useCompletePlanItem(orgId: string, assignmentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { itemId: string }) =>
      apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}/plan/items/${p.itemId}/done?date=${localToday()}`, { method: 'POST' }),
    onSuccess: (a) => {
      primeAndInvalidate(qc, orgId, assignmentId, a)
      void qc.invalidateQueries({ queryKey: qk.sessionsRoot(orgId) })
    },
  })
}

export function useAddPlanItem(orgId: string, assignmentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { workout_id: string; after_item_id?: string | null }) =>
      apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}/plan/items?date=${localToday()}`, { method: 'POST', body: JSON.stringify(p) }),
    onSuccess: (a) => primeAndInvalidate(qc, orgId, assignmentId, a),
  })
}

export function useRemovePlanItem(orgId: string, assignmentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { itemId: string }) =>
      apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}/plan/items/${p.itemId}?date=${localToday()}`, { method: 'DELETE' }),
    onSuccess: (a) => primeAndInvalidate(qc, orgId, assignmentId, a),
  })
}

export function useMovePlanItem(orgId: string, assignmentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { itemId: string; scheduled_date: string }) =>
      apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}/plan/items/${p.itemId}/move?date=${localToday()}`, { method: 'POST', body: JSON.stringify({ scheduled_date: p.scheduled_date }) }),
    onSuccess: (a) => primeAndInvalidate(qc, orgId, assignmentId, a),
  })
}

/** Optimistic apply of an id order onto a cached Plan (mirrors computePlan's grouping incl. the weekly date rules). */
function applyOrder(plan: Plan, itemIds: string[]): Plan {
  const byId = new Map([plan.next, ...plan.upcoming, ...plan.optional].filter((i): i is PlanItem => !!i).map((i) => [i.id, i]))
  const ordered = itemIds.map((id) => byId.get(id)).filter((i): i is PlanItem => !!i)
  const required = plan.mode === 'weekly'
    ? ordered.filter((i) => !i.is_optional).sort((a, b) => (a.scheduled_date ?? '').localeCompare(b.scheduled_date ?? ''))
    : ordered.filter((i) => !i.is_optional)
  // weekly: a rest day that has passed never stands in front of a workout (server/assignment-plan/next.ts)
  const day = localToday()
  const next = (plan.mode === 'weekly'
    ? required.find((i) => (i.scheduled_date ?? '') <= day && (i.workout || i.scheduled_date === day)) ?? required.find((i) => (i.scheduled_date ?? '') > day)
    : undefined) ?? required[0] ?? null
  const today = plan.mode === 'weekly'
    ? ordered.filter((i) => i.scheduled_date === day)
    : next ? [next] : []
  const optional = ordered.filter((i) => i.is_optional)
  return { ...plan, next, today, upcoming: required.filter((i) => i !== next), optional, optional_now: plan.mode === 'weekly' ? plan.optional_now : optional }
}

export function useReorderPlan(orgId: string, assignmentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { item_ids: string[]; plan_version: number }) =>
      apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}/plan/reorder?date=${localToday()}`, { method: 'POST', body: JSON.stringify(p) }),
    onMutate: async (p) => {
      await qc.cancelQueries({ queryKey: qk.plan(orgId, assignmentId) })
      const prevPlan = qc.getQueryData<Plan>(qk.plan(orgId, assignmentId))
      if (prevPlan) qc.setQueryData<Plan>(qk.plan(orgId, assignmentId), applyOrder(prevPlan, p.item_ids))
      const prevMine = qc.getQueriesData<Assignment[]>({ queryKey: qk.myAssignments(orgId) })
      for (const [key, list] of prevMine) {
        if (!list) continue
        qc.setQueryData(key, list.map((a) => (a.id === assignmentId && a.plan ? { ...a, plan: applyOrder(a.plan, p.item_ids) } : a)))
      }
      return { prevPlan, prevMine }
    },
    onError: (_err, _p, ctx) => {
      if (ctx?.prevPlan) qc.setQueryData(qk.plan(orgId, assignmentId), ctx.prevPlan)
      for (const [key, list] of ctx?.prevMine ?? []) qc.setQueryData(key, list)
    },
    onSuccess: (a) => primeAndInvalidate(qc, orgId, assignmentId, a),
    onSettled: (_a, err) => {
      if (err) void qc.invalidateQueries({ queryKey: qk.assignmentsRoot(orgId) }) // refetch server truth after rollback
    },
  })
}

export function useMySkippedItems(orgId: string | undefined) {
  return useQuery({
    queryKey: qk.skippedItems(orgId ?? ''),
    queryFn: () => apiJson<SkippedItem[]>(`/api/assignments/${orgId}/mine/skipped?limit=100`),
    enabled: !!orgId,
  })
}
