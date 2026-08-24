/**
 * Total-order helpers (plan DV1): the queue's `position` is a total order 1..N over ALL items.
 * Finished (done/skipped) items keep their RANK forever — only planned items are re-slotted.
 * Pure — the engines turn the returned id order into positions 1..N for plan_apply_items.
 */
import type { PlanItemStatus } from './shared.js'

export interface OrderRow {
  id: string
  position: number
  status: PlanItemStatus
}

/**
 * The full new id order: finished items stay at their rank; the requested planned order fills the
 * planned slots. null when orderedPlannedIds is not EXACTLY the current planned id set (stale
 * client → 409 plan_changed).
 */
export function mergeOrder(items: OrderRow[], orderedPlannedIds: string[]): string[] | null {
  const sorted = [...items].sort((a, b) => a.position - b.position)
  const plannedIds = new Set(sorted.filter((i) => i.status === 'planned').map((i) => i.id))
  if (orderedPlannedIds.length !== plannedIds.size) return null
  const seen = new Set<string>()
  for (const id of orderedPlannedIds) {
    if (!plannedIds.has(id) || seen.has(id)) return null
    seen.add(id)
  }
  let p = 0
  return sorted.map((i) => (i.status === 'planned' ? orderedPlannedIds[p++] : i.id))
}

/** Insert newId after afterId (or at the end when afterId is null/unknown). */
export function insertAt(orderedIds: string[], newId: string, afterId: string | null): string[] {
  const at = afterId ? orderedIds.indexOf(afterId) : -1
  if (at < 0) return [...orderedIds, newId]
  return [...orderedIds.slice(0, at + 1), newId, ...orderedIds.slice(at + 1)]
}
