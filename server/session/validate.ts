/**
 * Session input validation — the ONE normaliser for start, verdict (row logs), complete and the
 * list filters. Decisions live here (TS); the DB CHECKs (status list, completed_at consistency,
 * value ranges, note caps) and the partial UNIQUE (one in-progress session per athlete/org)
 * only refuse what slips past. Pure — the DB-backed binds live in start.ts / log.ts.
 */
import { PRESCRIPTION_LIMITS } from '../workout/prescription.js'
import { normalizeDescription } from '../social/post.js'

export const SESSION_STATUSES = ['in_progress', 'completed', 'abandoned'] as const
export type SessionStatus = (typeof SESSION_STATUSES)[number]

export const OUTCOMES = ['done', 'adjusted', 'skipped'] as const
export type Outcome = (typeof OUTCOMES)[number]

export const SESSION_LIMITS = {
  athleteNotesMax: 1000,
  adjustmentNoteMax: 280,
  setsMax: PRESCRIPTION_LIMITS.setsMax,
  repsMax: PRESCRIPTION_LIMITS.repsMax,
  kgMax: PRESCRIPTION_LIMITS.kgMax,
  timeSMax: PRESCRIPTION_LIMITS.timeSMax,
  distanceMMax: PRESCRIPTION_LIMITS.distanceMMax,
  caloriesMax: PRESCRIPTION_LIMITS.caloriesMax,
  rpeMin: 1,
  rpeMax: 10,
  rirMax: PRESCRIPTION_LIMITS.rirMax,
  listLimitDefault: 50,
  listLimitMax: 100,
} as const

/** Client-writable on POST /:orgId (G5). athlete_user_id / status / snapshot are server-owned. */
export const START_FIELDS = ['assignment_id', 'plan_item_id', 'workout_id'] as const
/** Client-writable on PUT …/rows/:position (G5). */
export const VERDICT_FIELDS = ['outcome', 'sets', 'adjustment_note'] as const
/** Client-writable on PUT …/rows/:position/sets/:setNumber (G5). */
export const SET_FIELDS = ['reps', 'weight_kg', 'time_s', 'distance_m', 'calories', 'rpe', 'rir', 'skipped'] as const
/** Client-writable on POST …/complete (G5). completed_at / status are server-owned. */
/** `description` (social 2026-11-26) is the post's text — shown to followers; `athlete_notes` stays secret. */
export const COMPLETE_FIELDS = ['athlete_notes', 'rpe_session', 'description'] as const

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

export function isSessionStatus(value: unknown): value is SessionStatus {
  return typeof value === 'string' && (SESSION_STATUSES as readonly string[]).includes(value)
}

export function isOutcome(value: unknown): value is Outcome {
  return typeof value === 'string' && (OUTCOMES as readonly string[]).includes(value)
}

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string }

/** A finite JSON number (never a numeric string) — the client sends numbers. */
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function normalizeText(raw: unknown, max: number, error: string): Validation<string | null> {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  if (typeof raw !== 'string') return { ok: false, error }
  const t = raw.trim()
  if (t.length > max) return { ok: false, error }
  return { ok: true, value: t.length === 0 ? null : t }
}

// ── start ──────────────────────────────────────────────────────────────────────────────────

export type StartInput =
  | { kind: 'plan_item'; assignment_id: string; plan_item_id: string }
  | { kind: 'adhoc'; workout_id: string }

/** Body already copied through START_FIELDS. Exactly one shape: {assignment_id, plan_item_id} or {workout_id}. */
export function normalizeStart(body: Record<string, unknown>): Validation<StartInput> {
  const hasItem = body.assignment_id !== undefined || body.plan_item_id !== undefined
  const hasWorkout = body.workout_id !== undefined
  if (hasItem && hasWorkout) return { ok: false, error: 'invalid_body' }
  if (hasItem) {
    if (!isUuid(body.assignment_id)) return { ok: false, error: 'invalid_assignment' }
    if (!isUuid(body.plan_item_id)) return { ok: false, error: 'invalid_plan_item' }
    return { ok: true, value: { kind: 'plan_item', assignment_id: body.assignment_id, plan_item_id: body.plan_item_id } }
  }
  if (hasWorkout) {
    if (!isUuid(body.workout_id)) return { ok: false, error: 'invalid_workout' }
    return { ok: true, value: { kind: 'adhoc', workout_id: body.workout_id } }
  }
  return { ok: false, error: 'invalid_body' }
}

// ── verdict (one snapshot row) ─────────────────────────────────────────────────────────────

/** The athlete's actual values for one performed set (adjusted). Missing → null. */
export interface ActualSet {
  reps: number | null
  weight_kg: number | null
  time_s: number | null
  distance_m: number | null
  calories: number | null
  rpe: number | null
  rir: number | null
}

export interface VerdictInput {
  outcome: Outcome
  /** adjusted only (1..setsMax); done/skipped ignore it. */
  sets: ActualSet[] | null
  adjustment_note: string | null
}

function intIn(v: unknown, max: number): Validation<number | null> {
  if (v === undefined || v === null) return { ok: true, value: null }
  const n = num(v)
  if (n === null || !Number.isInteger(n) || n < 0 || n > max) return { ok: false, error: 'invalid_sets' }
  return { ok: true, value: n }
}

function decIn(v: unknown, min: number, max: number): Validation<number | null> {
  if (v === undefined || v === null) return { ok: true, value: null }
  const n = num(v)
  if (n === null || n < min || n > max) return { ok: false, error: 'invalid_sets' }
  return { ok: true, value: Math.round(n * 100) / 100 }
}

function normalizeActualSet(raw: unknown): Validation<ActualSet> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'invalid_sets' }
  const s = raw as Record<string, unknown>
  const reps = intIn(s.reps, SESSION_LIMITS.repsMax)
  if (!reps.ok) return reps
  const weight = decIn(s.weight_kg, 0, SESSION_LIMITS.kgMax)
  if (!weight.ok) return weight
  const time = intIn(s.time_s, SESSION_LIMITS.timeSMax)
  if (!time.ok) return time
  const distance = intIn(s.distance_m, SESSION_LIMITS.distanceMMax)
  if (!distance.ok) return distance
  const calories = intIn(s.calories, SESSION_LIMITS.caloriesMax)
  if (!calories.ok) return calories
  const rpe = decIn(s.rpe, SESSION_LIMITS.rpeMin, SESSION_LIMITS.rpeMax)
  if (!rpe.ok) return rpe
  if (rpe.value !== null && Math.round(rpe.value * 2) !== rpe.value * 2) return { ok: false, error: 'invalid_sets' } // 0.5 steps
  const rir = intIn(s.rir, SESSION_LIMITS.rirMax)
  if (!rir.ok) return rir
  return { ok: true, value: { reps: reps.value, weight_kg: weight.value, time_s: time.value, distance_m: distance.value, calories: calories.value, rpe: rpe.value, rir: rir.value } }
}

/** Body already copied through VERDICT_FIELDS. */
export function normalizeVerdict(body: Record<string, unknown>): Validation<VerdictInput> {
  if (!isOutcome(body.outcome)) return { ok: false, error: 'invalid_outcome' }
  const note = normalizeText(body.adjustment_note, SESSION_LIMITS.adjustmentNoteMax, 'invalid_note')
  if (!note.ok) return note
  let sets: ActualSet[] | null = null
  if (body.outcome === 'adjusted') {
    if (!Array.isArray(body.sets) || body.sets.length < 1 || body.sets.length > SESSION_LIMITS.setsMax) return { ok: false, error: 'invalid_sets' }
    sets = []
    for (const raw of body.sets) {
      const s = normalizeActualSet(raw)
      if (!s.ok) return s
      sets.push(s.value)
    }
  }
  return { ok: true, value: { outcome: body.outcome, sets, adjustment_note: note.value } }
}

// ── one set ────────────────────────────────────────────────────────────────────────────────

const ACTUAL_KEYS = ['reps', 'weight_kg', 'time_s', 'distance_m', 'calories', 'rpe', 'rir'] as const

/** One set as the athlete logs it: skipped, or the values that differ from the plan (a key that is absent keeps the prescribed value). */
export interface SetInput {
  skipped: boolean
  patch: Partial<ActualSet>
}

/** Body already copied through SET_FIELDS. `{}` = "did it as prescribed". */
export function normalizeSetInput(body: Record<string, unknown>): Validation<SetInput> {
  if (body.skipped !== undefined && typeof body.skipped !== 'boolean') return { ok: false, error: 'invalid_sets' }
  const all = normalizeActualSet(body)
  if (!all.ok) return all
  const patch: Partial<ActualSet> = {}
  for (const k of ACTUAL_KEYS) if (body[k] !== undefined) patch[k] = all.value[k] as never
  return { ok: true, value: { skipped: body.skipped === true, patch } }
}

/** `:setNumber` path param → 1..setsMax. */
export function parseSetNumber(raw: string | undefined): number | null {
  if (raw === undefined || !/^\d{1,2}$/.test(raw)) return null
  const n = Number(raw)
  return n >= 1 && n <= SESSION_LIMITS.setsMax ? n : null
}

/** `:position` path param → non-negative integer. */
export function parsePosition(raw: string | undefined): number | null {
  if (raw === undefined || !/^\d{1,3}$/.test(raw)) return null
  return Number(raw)
}

// ── complete ───────────────────────────────────────────────────────────────────────────────

export interface CompleteInput {
  athlete_notes: string | null
  rpe_session: number | null
  /** The post's text (server/social/post.ts rules: ≤ 2000, trimmed, empty → null). */
  description: string | null
}

/** Body already copied through COMPLETE_FIELDS (an empty body is fine). */
export function normalizeComplete(body: Record<string, unknown>): Validation<CompleteInput> {
  const notes = normalizeText(body.athlete_notes, SESSION_LIMITS.athleteNotesMax, 'invalid_notes')
  if (!notes.ok) return notes
  let rpe: number | null = null
  if (body.rpe_session !== undefined && body.rpe_session !== null) {
    const n = num(body.rpe_session)
    if (n === null || n < SESSION_LIMITS.rpeMin || n > SESSION_LIMITS.rpeMax || Math.round(n * 2) !== n * 2) return { ok: false, error: 'invalid_rpe' }
    rpe = n
  }
  const description = normalizeDescription(body.description)
  if (!description.ok) return description
  return { ok: true, value: { athlete_notes: notes.value, rpe_session: rpe, description: description.value } }
}

// ── list filters ───────────────────────────────────────────────────────────────────────────

/** `?status=` — one status. Missing → null (no filter). */
export function parseStatusFilter(raw: string | undefined): Validation<SessionStatus | null> {
  if (raw === undefined || raw === '') return { ok: true, value: null }
  if (!isSessionStatus(raw)) return { ok: false, error: 'invalid_status_filter' }
  return { ok: true, value: raw }
}

/** `?offset=` — rows to skip (default 0). */
export function parseOffset(raw: string | undefined): Validation<number> {
  if (raw === undefined || raw === '') return { ok: true, value: 0 }
  return /^\d{1,6}$/.test(raw) ? { ok: true, value: Number(raw) } : { ok: false, error: 'invalid_offset' }
}

/** `?limit=` — 1..listLimitMax; missing → the default. */
export function parseLimit(raw: string | undefined): Validation<number> {
  if (raw === undefined || raw === '') return { ok: true, value: SESSION_LIMITS.listLimitDefault }
  if (!/^\d{1,3}$/.test(raw)) return { ok: false, error: 'invalid_limit' }
  const n = Number(raw)
  if (n < 1 || n > SESSION_LIMITS.listLimitMax) return { ok: false, error: 'invalid_limit' }
  return { ok: true, value: n }
}
