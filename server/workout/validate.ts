/**
 * Workout input validation — the ONE normaliser for the workout meta (create + patch) and for
 * the ordered row list (create-with-rows, PUT rows, duplicate). Decisions live here (TS); the DB
 * CHECKs (supabase/migrations/20260818000007_workouts.sql) only refuse what slips past.
 */
import { normalizePrescription, refuse, type Prescription } from './prescription.js'
import { normalizeTranslationMap, type Translations } from '../lib/translations.js'

export const WORKOUT_NAME_MAX = 120
export const WORKOUT_DESCRIPTION_MAX = 4000
const TRANSLATION_LIMITS = { nameMax: WORKOUT_NAME_MAX, descriptionMax: WORKOUT_DESCRIPTION_MAX, what: 'workout', originalHint: 'PATCH the workout\'s name' }
export const EST_DURATION_MIN = 1
export const EST_DURATION_MAX = 600
export const TAG_MAX_COUNT = 20
export const TAG_MAX_LENGTH = 40
export const ROWS_MAX = 60
export const SUPERSET_RE = /^[A-Z0-9]{1,8}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Client-writable workout meta (G5). Server-owned: id, org_id, slug, created_by, timestamps, deleted_at. */
export const WRITABLE_FIELDS = ['name', 'description', 'est_duration_min', 'tags', 'translations'] as const
export type WritableField = (typeof WRITABLE_FIELDS)[number]

/** Client-writable row keys (G5). Server-owned: workout_id, position (= array index), progression, timestamps. */
export const ROW_WRITABLE_FIELDS = ['id', 'exercise_id', 'superset_group', 'prescription'] as const

export interface WorkoutInput {
  name: string
  description: string | null
  est_duration_min: number | null
  tags: string[]
  /** The name/description in other languages (server/lib/translations.ts). */
  translations: Translations
}

/** A normalised row ready for the RPC. `id` is present only when the client sent one (checked against the workout by rows.ts). */
export interface RowInput {
  id?: string
  exercise_id: string
  position: number
  superset_group: string | null
  prescription: Prescription
}

/** `message` (the row list only): where it is and what belongs there — "rows[2].prescription.sets[1].reps: a whole number, 1–999." */
export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string; message?: string }

function optionalText(v: unknown, max: number, field: string): ValidationResult<string | null> {
  if (v === undefined || v === null) return { ok: true, value: null }
  if (typeof v !== 'string') return { ok: false, error: `invalid_${field}` }
  const t = v.trim()
  if (t.length === 0) return { ok: true, value: null }
  if (t.length > max) return { ok: false, error: `invalid_${field}` }
  return { ok: true, value: t }
}

function name(v: unknown): ValidationResult<string> {
  if (typeof v !== 'string') return { ok: false, error: 'invalid_name' }
  const t = v.trim()
  if (t.length === 0 || t.length > WORKOUT_NAME_MAX) return { ok: false, error: 'invalid_name' }
  return { ok: true, value: t }
}

function duration(v: unknown): ValidationResult<number | null> {
  if (v === undefined || v === null || v === '') return { ok: true, value: null }
  if (typeof v !== 'number' || !Number.isInteger(v) || v < EST_DURATION_MIN || v > EST_DURATION_MAX) return { ok: false, error: 'invalid_est_duration_min' }
  return { ok: true, value: v }
}

/** Free tags: trimmed, non-empty, de-duplicated, capped in count and length. */
function tags(v: unknown): ValidationResult<string[]> {
  if (v === undefined || v === null) return { ok: true, value: [] }
  if (!Array.isArray(v)) return { ok: false, error: 'invalid_tags' }
  const out: string[] = []
  for (const item of v) {
    if (typeof item !== 'string') return { ok: false, error: 'invalid_tags' }
    const t = item.trim()
    if (t.length === 0) continue
    if (t.length > TAG_MAX_LENGTH) return { ok: false, error: 'invalid_tags' }
    if (!out.includes(t)) out.push(t)
  }
  if (out.length > TAG_MAX_COUNT) return { ok: false, error: 'invalid_tags' }
  return { ok: true, value: out }
}

/** Full validation for CREATE (defaults applied). The routes copy through WRITABLE_FIELDS first. */
export function normalizeWorkoutInput(body: unknown): ValidationResult<WorkoutInput> {
  if (!body || typeof body !== 'object') return { ok: false, error: 'invalid_body' }
  const b = body as Record<string, unknown>
  const n = name(b.name)
  if (!n.ok) return n
  const d = optionalText(b.description, WORKOUT_DESCRIPTION_MAX, 'description')
  if (!d.ok) return d
  const dur = duration(b.est_duration_min)
  if (!dur.ok) return dur
  const tg = tags(b.tags)
  if (!tg.ok) return tg
  const tr = b.translations === undefined || b.translations === null ? { ok: true as const, value: {} } : normalizeTranslationMap(b.translations, TRANSLATION_LIMITS)
  if (!tr.ok) return { ok: false, error: tr.error }
  return { ok: true, value: { name: n.value, description: d.value, est_duration_min: dur.value, tags: tg.value, translations: tr.value } }
}

/** Partial validation for PATCH: only present keys. `name` may not be cleared. */
export function normalizeWorkoutPatch(body: unknown): ValidationResult<Partial<WorkoutInput>> {
  if (!body || typeof body !== 'object') return { ok: false, error: 'invalid_body' }
  const b = body as Record<string, unknown>
  const out: Partial<WorkoutInput> = {}
  if ('name' in b) {
    const n = name(b.name)
    if (!n.ok) return n
    out.name = n.value
  }
  if ('description' in b) {
    const d = optionalText(b.description, WORKOUT_DESCRIPTION_MAX, 'description')
    if (!d.ok) return d
    out.description = d.value
  }
  if ('est_duration_min' in b) {
    const dur = duration(b.est_duration_min)
    if (!dur.ok) return dur
    out.est_duration_min = dur.value
  }
  if ('tags' in b) {
    const tg = tags(b.tags)
    if (!tg.ok) return tg
    out.tags = tg.value
  }
  if ('translations' in b) {
    const tr = normalizeTranslationMap(b.translations ?? {}, TRANSLATION_LIMITS)
    if (!tr.ok) return { ok: false, error: tr.error }
    out.translations = tr.value
  }
  if (Object.keys(out).length === 0) return { ok: false, error: 'no_valid_fields' }
  return { ok: true, value: out }
}

/**
 * The ordered row list. Position = array index (the client never sends positions); ids are
 * optional (existing rows) and must be uuid-shaped; exercise ids uuid-shaped; superset group is
 * upper-cased; the prescription goes through normalizePrescription. Ownership of ids and
 * exercises is checked against the DB by rows.ts — this function is pure. A refusal names the row,
 * the set and the field (`message`), so whoever wrote 30 sets knows which one to change.
 */
export function normalizeRows(v: unknown): ValidationResult<RowInput[]> {
  if (!Array.isArray(v) || v.length > ROWS_MAX) return refuse('invalid_rows', 'rows', `a list of at most ${ROWS_MAX} rows.`)
  const out: RowInput[] = []
  const seenIds = new Set<string>()
  for (let i = 0; i < v.length; i++) {
    const r = v[i]
    const at = `rows[${i}]`
    if (!r || typeof r !== 'object' || Array.isArray(r)) return refuse('invalid_rows', at, 'an object with exercise_id and prescription.')
    const row = r as Record<string, unknown>
    if (typeof row.exercise_id !== 'string' || !UUID_RE.test(row.exercise_id)) return refuse('invalid_exercise', `${at}.exercise_id`, 'the id of an exercise.')
    let id: string | undefined
    if (row.id !== undefined && row.id !== null) {
      id = typeof row.id === 'string' && UUID_RE.test(row.id) ? row.id.toLowerCase() : undefined
      if (!id || seenIds.has(id)) return refuse('invalid_row_id', `${at}.id`, 'the id of a row of this workout, once; leave it out for a new row.')
      seenIds.add(id)
    }
    let superset: string | null = null
    if (row.superset_group !== undefined && row.superset_group !== null) {
      const s = typeof row.superset_group === 'string' ? row.superset_group.trim().toUpperCase() : null
      if (s === null || (s.length > 0 && !SUPERSET_RE.test(s))) {
        return refuse('invalid_superset_group', `${at}.superset_group`, '1–8 letters or digits, the same on every row of the superset, e.g. "A".')
      }
      if (s.length > 0) superset = s
    }
    const p = normalizePrescription(row.prescription)
    if (!p.ok) return { ...p, message: `${at}.prescription.${p.message}` }
    const item: RowInput = { exercise_id: row.exercise_id.toLowerCase(), position: i, superset_group: superset, prescription: p.value }
    if (id) item.id = id
    out.push(item)
  }
  return { ok: true, value: out }
}
