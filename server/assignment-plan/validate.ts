/**
 * Plan input validation — the ONE normaliser for skip/add/move/reorder bodies (G5: positive
 * allow-lists, server-owned fields never read from the body). Pure; DB binds live in the engines.
 */
import { isValidIsoDate } from '../program-schedule/next.js'

export const SKIP_NOTE_MAX = 280
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string }

/** POST …/skip { reason? } */
export function normalizeSkip(body: unknown): Validation<{ reason: string | null }> {
  const raw = body === null || body === undefined ? {} : body
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'invalid_body' }
  const reason = (raw as Record<string, unknown>).reason
  if (reason === undefined || reason === null) return { ok: true, value: { reason: null } }
  if (typeof reason !== 'string') return { ok: false, error: 'invalid_reason' }
  const t = reason.trim()
  if (t.length > SKIP_NOTE_MAX) return { ok: false, error: 'invalid_reason' }
  return { ok: true, value: { reason: t.length === 0 ? null : t } }
}

/** POST …/plan/items { workout_id, after_item_id? } */
export function normalizeAdd(body: unknown): Validation<{ workout_id: string; after_item_id: string | null }> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'invalid_body' }
  const b = body as Record<string, unknown>
  if (!isUuid(b.workout_id)) return { ok: false, error: 'invalid_workout' }
  if (b.after_item_id !== undefined && b.after_item_id !== null && !isUuid(b.after_item_id)) return { ok: false, error: 'invalid_item' }
  return { ok: true, value: { workout_id: b.workout_id, after_item_id: isUuid(b.after_item_id) ? b.after_item_id : null } }
}

/** POST …/items/:itemId/move { scheduled_date } — weekly only (engine checks the mode). */
export function normalizeMove(body: unknown): Validation<{ scheduled_date: string }> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'invalid_body' }
  const d = (body as Record<string, unknown>).scheduled_date
  if (!isValidIsoDate(d)) return { ok: false, error: 'invalid_date' }
  return { ok: true, value: { scheduled_date: d } }
}

/** POST …/plan/reorder { item_ids, plan_version } */
export function normalizeReorder(body: unknown): Validation<{ item_ids: string[]; plan_version: number }> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'invalid_body' }
  const b = body as Record<string, unknown>
  if (!Array.isArray(b.item_ids) || b.item_ids.length === 0 || b.item_ids.length > 500 || !b.item_ids.every(isUuid)) {
    return { ok: false, error: 'invalid_items' }
  }
  if (typeof b.plan_version !== 'number' || !Number.isInteger(b.plan_version) || b.plan_version < 1) {
    return { ok: false, error: 'invalid_version' }
  }
  return { ok: true, value: { item_ids: b.item_ids as string[], plan_version: b.plan_version } }
}
