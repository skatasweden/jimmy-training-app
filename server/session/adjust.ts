/**
 * Changing the session while it runs (2026-12-17, the owner's list §10 scenario 3): the person
 * does the exercises in another order ("this one later — the rack is taken"), or swaps one for
 * another (the machine is taken, something hurts). THE engine for every path (app, /api/v1, MCP).
 *
 *   order   `row_order`: the snapshot row positions in the order the person does them. The coach
 *           script (server/coach/script.ts) stays the one definition of the order — it reads
 *           this list; a superset moves as one block. null = back to the plan's order.
 *   swap    `row_swaps[position]`: the exercise done instead, from the shared list. The snapshot
 *           is never rewritten (it is what the plan asked for); sets logged from now on carry
 *           the new exercise's id, sets already logged keep theirs. The person's max in it is
 *           kept with the swap, so a % load is still their own kilos. null = undo the swap.
 *
 * Only a session in progress (409 not_in_progress); both columns are frozen with the record when
 * the session is completed (DB guard).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { effectiveAbilities } from '../ability/read.js'
import { pickAllowed } from '../middleware/org-access.js'
import { readSession, readSessionRow } from './read.js'
import type { SessionDto } from './shared.js'
import { readSnapshot, readSwaps, type SwappedExercise } from './snapshot.js'
import { isUuid } from './validate.js'

export type AdjustResult =
  | { ok: true; session: SessionDto }
  | { ok: false; status: 400 | 404 | 409 | 500; error: string }

/** Client-writable on PUT …/order and PUT …/rows/:position/exercise. */
export const ORDER_FIELDS = ['order'] as const
export const SWAP_FIELDS = ['exercise_id'] as const

async function update(supabase: SupabaseClient, orgId: string, sessionId: string, patch: Record<string, unknown>): Promise<AdjustResult> {
  const { data, error } = await supabase
    .from('workout_sessions').update(patch)
    .eq('id', sessionId).eq('org_id', orgId).eq('status', 'in_progress').is('deleted_at', null)
    .select('id').maybeSingle()
  if (error) {
    console.error('[session] adjust failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 409, error: 'not_in_progress' }
  const dto = await readSession(supabase, orgId, sessionId)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, session: dto }
}

/** `{ order: [positions…] }` — every row of the snapshot exactly once — or `{ order: null }`. */
export async function reorderSession(supabase: SupabaseClient, orgId: string, sessionId: string, body: unknown): Promise<AdjustResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'invalid_body' }
  const { order } = pickAllowed(body as Record<string, unknown>, ORDER_FIELDS)
  if (order !== null && !Array.isArray(order)) return { ok: false, status: 400, error: 'invalid_order' }

  const row = await readSessionRow(supabase, orgId, sessionId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'in_progress') return { ok: false, status: 409, error: 'not_in_progress' }
  if (order === null) return update(supabase, orgId, sessionId, { row_order: null })

  const positions = readSnapshot(row.prescription_snapshot).rows.map((r) => r.position)
  const list = order as unknown[]
  const ints = list.filter((p): p is number => typeof p === 'number' && Number.isInteger(p))
  const valid = ints.length === list.length && list.length === positions.length && new Set(ints).size === ints.length && ints.every((p) => positions.includes(p))
  if (!valid) return { ok: false, status: 400, error: 'invalid_order' }
  return update(supabase, orgId, sessionId, { row_order: ints })
}

/** `{ exercise_id }` — an exercise of the shared list — or `{ exercise_id: null }` to undo a swap. */
export async function swapExercise(supabase: SupabaseClient, orgId: string, sessionId: string, position: number, body: unknown): Promise<AdjustResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'invalid_body' }
  const { exercise_id: exerciseId } = pickAllowed(body as Record<string, unknown>, SWAP_FIELDS)
  if (exerciseId !== null && !isUuid(exerciseId)) return { ok: false, status: 400, error: 'invalid_exercise' }

  const row = await readSessionRow(supabase, orgId, sessionId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'in_progress') return { ok: false, status: 409, error: 'not_in_progress' }
  const planned = readSnapshot(row.prescription_snapshot).rows.find((r) => r.position === position)
  if (!planned) return { ok: false, status: 404, error: 'not_found' }

  const swaps = Object.fromEntries([...readSwaps(row.row_swaps)].map(([p, e]) => [String(p), e]))
  if (exerciseId === null || (exerciseId as string).toLowerCase() === planned.exercise_id.toLowerCase()) {
    delete swaps[String(position)]
    return update(supabase, orgId, sessionId, { row_swaps: swaps })
  }
  const { data, error } = await supabase
    .from('exercises').select('id, name, load_type, movement_pattern')
    .eq('id', exerciseId as string).is('org_id', null).is('deleted_at', null).maybeSingle()
  if (error) {
    console.error('[session] swap exercise read failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 400, error: 'invalid_exercise' }
  const exercise = data as SwappedExercise
  const abilities = await effectiveAbilities(supabase, orgId, row.athlete_user_id, [{ position, exercise_id: exercise.id, prescription: planned.prescription }])
  if (!abilities) return { ok: false, status: 500, error: 'update_failed' }
  const max = abilities.one_rm_kg?.[exercise.id]
  swaps[String(position)] = { ...exercise, ...(max ? { one_rm_kg: max } : {}) }
  return update(supabase, orgId, sessionId, { row_swaps: swaps })
}
