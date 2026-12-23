/**
 * Program input validation — the ONE normaliser for the program meta (create + patch) and for
 * the day list (create-with-days, PUT days, duplicate). Decisions live here (TS); the DB CHECKs
 * and protection triggers (supabase/migrations/20260818000008_programs.sql) only refuse what
 * slips past. Pure functions — the DB-backed binds (workouts, day ids, current mode) live in
 * days.ts / update.ts.
 */
import { normalizeTranslationMap, type Translations } from '../lib/translations.js'

export const SCHEDULE_MODES = ['sequence', 'weekly'] as const
export type ScheduleMode = (typeof SCHEDULE_MODES)[number]

export const PROGRAM_VISIBILITIES = ['private', 'public'] as const
export type ProgramVisibility = (typeof PROGRAM_VISIBILITIES)[number]

export const PROGRAM_NAME_MAX = 120
export const PROGRAM_DESCRIPTION_MAX = 4000
export const PROGRAM_CATEGORY_MAX = 40
export const LENGTH_WEEKS_MIN = 1
export const LENGTH_WEEKS_MAX = 52
export const LENGTH_WEEKS_DEFAULT = 4
export const DAYS_MAX = 400
export const DAY_LABEL_MAX = 80
const PROGRAM_TRANSLATION_LIMITS = { nameMax: PROGRAM_NAME_MAX, descriptionMax: PROGRAM_DESCRIPTION_MAX, what: 'program', originalHint: 'PATCH the program\'s name' }
const DAY_TRANSLATION_LIMITS = { nameMax: DAY_LABEL_MAX, descriptionMax: 0, what: 'day', originalHint: 'the day\'s label' }
export const DAY_NOTES_MAX = 1000
/** What a rest day is called when `workout_id: null` came without a label. */
const REST_DAY = { label: 'Vila', translations: { en: { name: 'Rest' }, fi: { name: 'Lepo' } } as Translations }
export const WEEKDAY_MIN = 1
export const WEEKDAY_MAX = 7
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Client-writable program meta (G5). Server-owned: id, org_id, slug, cover, visibility-on-create, source_program_id, created_by, timestamps, deleted_at. */
export const WRITABLE_FIELDS = ['name', 'description', 'category', 'schedule_mode', 'length_weeks', 'is_template', 'translations'] as const
export type WritableField = (typeof WRITABLE_FIELDS)[number]

/** PATCH additionally allows visibility (publish/unpublish — update.ts enforces the >=1-day rule). */
export const PATCH_WRITABLE_FIELDS = [...WRITABLE_FIELDS, 'visibility'] as const

/**
 * Client-writable day keys (G5). Server-owned: program_id, sequence_index (= array index + 1),
 * slot (= ordinal within the cell), timestamps. `week_number` / `weekday` are only meaningful in
 * weekly mode (a sequence payload carrying them is refused — D3).
 */
export const DAY_WRITABLE_FIELDS = ['id', 'workout_id', 'week_number', 'weekday', 'label', 'notes', 'is_optional', 'translations'] as const

export interface ProgramInput {
  name: string
  description: string | null
  category: string | null
  schedule_mode: ScheduleMode
  length_weeks: number | null
  is_template: boolean
  /** The name/description in other languages (server/lib/translations.ts). */
  translations: Translations
}

/** Partial patch as validated by the pure normaliser; the mode/length/publish cross-checks that need the current row live in update.ts. */
export interface ProgramPatch {
  name?: string
  description?: string | null
  category?: string | null
  schedule_mode?: ScheduleMode
  length_weeks?: number | null
  is_template?: boolean
  visibility?: ProgramVisibility
  translations?: Translations
}

/** A normalised day ready for the RPC. `id` is present only when the client sent one (checked against the program by days.ts). */
export interface DayInput {
  id?: string
  workout_id: string | null
  sequence_index: number | null
  week_number: number | null
  weekday: number | null
  slot: number
  label: string | null
  notes: string | null
  is_optional: boolean
  /** The label in other languages (`name` = the label). */
  translations: Translations
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string }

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
  if (t.length === 0 || t.length > PROGRAM_NAME_MAX) return { ok: false, error: 'invalid_name' }
  return { ok: true, value: t }
}

function mode(v: unknown): ValidationResult<ScheduleMode> {
  if (typeof v !== 'string' || !(SCHEDULE_MODES as readonly string[]).includes(v)) return { ok: false, error: 'invalid_schedule_mode' }
  return { ok: true, value: v as ScheduleMode }
}

/** `length_weeks` as sent: null/absent → null; otherwise an integer 1–52. Mode consistency is checked by the caller. */
function lengthWeeks(v: unknown): ValidationResult<number | null> {
  if (v === undefined || v === null || v === '') return { ok: true, value: null }
  if (typeof v !== 'number' || !Number.isInteger(v) || v < LENGTH_WEEKS_MIN || v > LENGTH_WEEKS_MAX) return { ok: false, error: 'invalid_length_weeks' }
  return { ok: true, value: v }
}

function bool(v: unknown, field: string, fallback: boolean): ValidationResult<boolean> {
  if (v === undefined || v === null) return { ok: true, value: fallback }
  if (typeof v !== 'boolean') return { ok: false, error: `invalid_${field}` }
  return { ok: true, value: v }
}

/**
 * Resolve `length_weeks` against a mode: weekly → the value or the default; sequence → must be
 * absent (a value is a contradiction the client should learn about, not a silent drop).
 */
export function resolveLengthWeeks(m: ScheduleMode, v: number | null): ValidationResult<number | null> {
  if (m === 'weekly') return { ok: true, value: v ?? LENGTH_WEEKS_DEFAULT }
  if (v !== null) return { ok: false, error: 'invalid_length_weeks' }
  return { ok: true, value: null }
}

/** Full validation for CREATE (defaults applied: mode sequence, weekly length 4, not a template). The routes copy through WRITABLE_FIELDS first. */
export function normalizeProgramInput(body: unknown): ValidationResult<ProgramInput> {
  if (!body || typeof body !== 'object') return { ok: false, error: 'invalid_body' }
  const b = body as Record<string, unknown>
  const n = name(b.name)
  if (!n.ok) return n
  const d = optionalText(b.description, PROGRAM_DESCRIPTION_MAX, 'description')
  if (!d.ok) return d
  const cat = optionalText(b.category, PROGRAM_CATEGORY_MAX, 'category')
  if (!cat.ok) return cat
  const m = b.schedule_mode === undefined || b.schedule_mode === null ? { ok: true as const, value: 'sequence' as ScheduleMode } : mode(b.schedule_mode)
  if (!m.ok) return m
  const lw = lengthWeeks(b.length_weeks)
  if (!lw.ok) return lw
  const resolved = resolveLengthWeeks(m.value, lw.value)
  if (!resolved.ok) return resolved
  const tpl = bool(b.is_template, 'is_template', false)
  if (!tpl.ok) return tpl
  const tr = b.translations === undefined || b.translations === null ? { ok: true as const, value: {} } : normalizeTranslationMap(b.translations, PROGRAM_TRANSLATION_LIMITS)
  if (!tr.ok) return { ok: false, error: tr.error }
  return { ok: true, value: { name: n.value, description: d.value, category: cat.value, schedule_mode: m.value, length_weeks: resolved.value, is_template: tpl.value, translations: tr.value } }
}

/** Partial validation for PATCH: only present keys. `name` may not be cleared. Mode ↔ length consistency is resolved by update.ts against the current row. */
export function normalizeProgramPatch(body: unknown): ValidationResult<ProgramPatch> {
  if (!body || typeof body !== 'object') return { ok: false, error: 'invalid_body' }
  const b = body as Record<string, unknown>
  const out: ProgramPatch = {}
  if ('name' in b) {
    const n = name(b.name)
    if (!n.ok) return n
    out.name = n.value
  }
  if ('description' in b) {
    const d = optionalText(b.description, PROGRAM_DESCRIPTION_MAX, 'description')
    if (!d.ok) return d
    out.description = d.value
  }
  if ('category' in b) {
    const cat = optionalText(b.category, PROGRAM_CATEGORY_MAX, 'category')
    if (!cat.ok) return cat
    out.category = cat.value
  }
  if ('schedule_mode' in b) {
    const m = mode(b.schedule_mode)
    if (!m.ok) return m
    out.schedule_mode = m.value
  }
  if ('length_weeks' in b) {
    const lw = lengthWeeks(b.length_weeks)
    if (!lw.ok) return lw
    out.length_weeks = lw.value
  }
  if ('is_template' in b) {
    if (typeof b.is_template !== 'boolean') return { ok: false, error: 'invalid_is_template' }
    out.is_template = b.is_template
  }
  if ('visibility' in b) {
    if (typeof b.visibility !== 'string' || !(PROGRAM_VISIBILITIES as readonly string[]).includes(b.visibility)) return { ok: false, error: 'invalid_visibility' }
    out.visibility = b.visibility as ProgramVisibility
  }
  if ('translations' in b) {
    const tr = normalizeTranslationMap(b.translations ?? {}, PROGRAM_TRANSLATION_LIMITS)
    if (!tr.ok) return { ok: false, error: tr.error }
    out.translations = tr.value
  }
  if (Object.keys(out).length === 0) return { ok: false, error: 'no_valid_fields' }
  return { ok: true, value: out }
}

/**
 * The day list for a program in `m` mode. Positions are server-owned (D4): sequence →
 * `sequence_index = index + 1`, week/weekday must be absent; weekly → `week_number` 1..lengthWeeks
 * and `weekday` 1..7 required, `slot` = 1-based ordinal within the (week, weekday) cell in array
 * order. A day is a workout OR a rest marker with a label (D5); `workout_id: null` alone says "rest
 * day" and is labelled "Vila". Ownership of ids and workouts is checked against the DB by days.ts —
 * this function is pure.
 */
export function normalizeDays(m: ScheduleMode, lengthWeeks: number | null, v: unknown): ValidationResult<DayInput[]> {
  if (!Array.isArray(v)) return { ok: false, error: 'invalid_days' }
  if (v.length > DAYS_MAX) return { ok: false, error: 'invalid_days' }
  const out: DayInput[] = []
  const seenIds = new Set<string>()
  const cellCount = new Map<string, number>()
  for (let i = 0; i < v.length; i++) {
    const r = v[i]
    if (!r || typeof r !== 'object' || Array.isArray(r)) return { ok: false, error: 'invalid_days' }
    const day = r as Record<string, unknown>

    let id: string | undefined
    if (day.id !== undefined && day.id !== null) {
      if (typeof day.id !== 'string' || !UUID_RE.test(day.id)) return { ok: false, error: 'invalid_day_id' }
      id = day.id.toLowerCase()
      if (seenIds.has(id)) return { ok: false, error: 'invalid_day_id' }
      seenIds.add(id)
    }

    let workoutId: string | null = null
    if (day.workout_id !== undefined && day.workout_id !== null && day.workout_id !== '') {
      if (typeof day.workout_id !== 'string' || !UUID_RE.test(day.workout_id)) return { ok: false, error: 'invalid_workout' }
      workoutId = day.workout_id.toLowerCase()
    }

    const label = optionalText(day.label, DAY_LABEL_MAX, 'label')
    if (!label.ok) return label
    const notes = optionalText(day.notes, DAY_NOTES_MAX, 'notes')
    if (!notes.ok) return notes
    const optional = bool(day.is_optional, 'is_optional', false)
    if (!optional.ok) return optional
    const tr = day.translations === undefined || day.translations === null ? { ok: true as const, value: {} } : normalizeTranslationMap(day.translations, DAY_TRANSLATION_LIMITS)
    if (!tr.ok) return { ok: false, error: tr.error }
    if (workoutId === null && label.value === null) {
      if (day.workout_id !== null) return { ok: false, error: 'invalid_day' }
      label.value = REST_DAY.label
      if (Object.keys(tr.value).length === 0) tr.value = REST_DAY.translations
    }

    const hasWeek = day.week_number !== undefined && day.week_number !== null
    const hasWeekday = day.weekday !== undefined && day.weekday !== null

    if (m === 'sequence') {
      if (hasWeek || hasWeekday) return { ok: false, error: 'invalid_day_shape' }
      out.push({ ...(id ? { id } : {}), workout_id: workoutId, sequence_index: i + 1, week_number: null, weekday: null, slot: 1, label: label.value, notes: notes.value, is_optional: optional.value, translations: tr.value })
      continue
    }

    // weekly
    const maxWeek = lengthWeeks ?? LENGTH_WEEKS_DEFAULT
    if (!hasWeek || typeof day.week_number !== 'number' || !Number.isInteger(day.week_number) || day.week_number < 1 || day.week_number > maxWeek) return { ok: false, error: 'invalid_week' }
    if (!hasWeekday || typeof day.weekday !== 'number' || !Number.isInteger(day.weekday) || day.weekday < WEEKDAY_MIN || day.weekday > WEEKDAY_MAX) return { ok: false, error: 'invalid_weekday' }
    const cellKey = `${day.week_number}:${day.weekday}`
    const slot = (cellCount.get(cellKey) ?? 0) + 1
    cellCount.set(cellKey, slot)
    out.push({ ...(id ? { id } : {}), workout_id: workoutId, sequence_index: null, week_number: day.week_number, weekday: day.weekday, slot, label: label.value, notes: notes.value, is_optional: optional.value, translations: tr.value })
  }
  return { ok: true, value: out }
}

/** Highest planned week among weekly days (0 when none) — used to refuse a `length_weeks` shrink that would orphan days. */
export function maxPlannedWeek(days: Array<{ week_number: number | null }>): number {
  let max = 0
  for (const d of days) if (d.week_number !== null && d.week_number > max) max = d.week_number
  return max
}
