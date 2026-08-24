/**
 * Assignment input validation — the ONE normaliser for create (coach + self) and patch, plus the
 * status machine table. Decisions live here (TS); the DB CHECKs (status list, ended_at
 * consistency, cursor ≥ 0, notes ≤ 1000) and the partial UNIQUE (one open per athlete/program)
 * only refuse what slips past. Pure — the DB-backed binds (program live in org, athlete member)
 * live in create.ts.
 */
import { isValidIsoDate } from '../program-schedule/next.js'

export const ASSIGNMENT_STATUSES = ['active', 'paused', 'completed', 'cancelled'] as const
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number]
/** "open" = the athlete is following the program right now (D3). */
export const OPEN_STATUSES: readonly AssignmentStatus[] = ['active', 'paused']
export const NOTES_MAX = 1000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Client-writable on PATCH (G5). status → transition routes only; the plan → server/assignment-plan/. */
export const WRITABLE_FIELDS = ['start_date', 'notes'] as const
/** Client-writable on POST /:orgId (coach). POST /self accepts program_id + start_date only. */
export const CREATE_FIELDS = ['program_id', 'athlete_user_id', 'start_date', 'notes'] as const
export const SELF_CREATE_FIELDS = ['program_id', 'start_date'] as const

export const TRANSITIONS = ['pause', 'resume', 'complete', 'cancel'] as const
export type Transition = (typeof TRANSITIONS)[number]

/** D2 — the only legal moves. Anything else is 409 invalid_transition. */
export const TRANSITION_TABLE: Record<Transition, { from: readonly AssignmentStatus[]; to: AssignmentStatus }> = {
  pause: { from: ['active'], to: 'paused' },
  resume: { from: ['paused'], to: 'active' },
  complete: { from: ['active', 'paused'], to: 'completed' },
  cancel: { from: ['active', 'paused'], to: 'cancelled' },
}

export function isTransition(value: unknown): value is Transition {
  return typeof value === 'string' && (TRANSITIONS as readonly string[]).includes(value)
}

export function isAssignmentStatus(value: unknown): value is AssignmentStatus {
  return typeof value === 'string' && (ASSIGNMENT_STATUSES as readonly string[]).includes(value)
}

export function isTerminal(status: AssignmentStatus): boolean {
  return status === 'completed' || status === 'cancelled'
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string }

export interface CreateInput {
  program_id: string
  /** null = the caller (self-assign); resolved by create.ts. */
  athlete_user_id: string | null
  start_date: string | null
  notes: string | null
}

function normalizeNotes(raw: unknown): Validation<string | null> {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  if (typeof raw !== 'string') return { ok: false, error: 'invalid_notes' }
  const t = raw.trim()
  if (t.length > NOTES_MAX) return { ok: false, error: 'invalid_notes' }
  return { ok: true, value: t.length === 0 ? null : t }
}

function normalizeStartDate(raw: unknown): Validation<string | null> {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null }
  if (!isValidIsoDate(raw)) return { ok: false, error: 'invalid_start_date' }
  return { ok: true, value: raw }
}

/** Coach create body (already copied through CREATE_FIELDS) or self body (SELF_CREATE_FIELDS, `self = true`). */
export function normalizeCreate(body: Record<string, unknown>, self: boolean): Validation<CreateInput> {
  if (!isUuid(body.program_id)) return { ok: false, error: 'invalid_program' }
  let athlete: string | null = null
  if (!self) {
    if (!isUuid(body.athlete_user_id)) return { ok: false, error: 'invalid_athlete' }
    athlete = body.athlete_user_id
  }
  const start = normalizeStartDate(body.start_date)
  if (!start.ok) return start
  const notes = self ? { ok: true as const, value: null } : normalizeNotes(body.notes)
  if (!notes.ok) return notes
  return { ok: true, value: { program_id: body.program_id, athlete_user_id: athlete, start_date: start.value, notes: notes.value } }
}

export interface AssignmentPatch {
  start_date?: string
  notes?: string | null
}

/** PATCH body already copied through WRITABLE_FIELDS. Empty → no_valid_fields. */
export function normalizePatch(body: Record<string, unknown>): Validation<AssignmentPatch> {
  const out: AssignmentPatch = {}
  if ('start_date' in body) {
    if (!isValidIsoDate(body.start_date)) return { ok: false, error: 'invalid_start_date' }
    out.start_date = body.start_date
  }
  if ('notes' in body) {
    const n = normalizeNotes(body.notes)
    if (!n.ok) return n
    out.notes = n.value
  }
  if (Object.keys(out).length === 0) return { ok: false, error: 'no_valid_fields' }
  return { ok: true, value: out }
}

/** `?date=` — the client's local calendar day. Missing → null (caller defaults to the UTC day). */
export function parseDateParam(raw: string | undefined): Validation<string | null> {
  if (raw === undefined || raw === '') return { ok: true, value: null }
  if (!isValidIsoDate(raw)) return { ok: false, error: 'invalid_date' }
  return { ok: true, value: raw }
}

/** `?status=` — one status or `open`. Missing → null (no filter). */
export function parseStatusFilter(raw: string | undefined): Validation<AssignmentStatus[] | null> {
  if (raw === undefined || raw === '') return { ok: true, value: null }
  if (raw === 'open') return { ok: true, value: [...OPEN_STATUSES] }
  if (!isAssignmentStatus(raw)) return { ok: false, error: 'invalid_status_filter' }
  return { ok: true, value: [raw] }
}
