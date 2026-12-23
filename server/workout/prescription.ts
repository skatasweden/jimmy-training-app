/**
 * The typed prescription schema — THE definition of what a workout row prescribes (docs/DOMAIN-
 * MODEL.md §3.2 + the freerider evidence in §6). Stored as jsonb on workout_exercises.prescription;
 * the DB only checks "is an object", every rule lives here. Designed for the freerider program,
 * shipped with the generic UI: per-set targets, eleven load kinds, RPE/RIR per set, rep ranges,
 * time and distance sets. Free text lives ONLY in `notes`.
 *
 *   Prescription = { sets: SetTarget[1..50], rest_s?, tempo?, notes?, notes_translations?, once? }
 *   SetTarget    = { reps | reps_range{min,max} | time_s | distance_m | calories   (exactly one)
 *                    max?: reps | calories | distance_m   (2026-12-23, see below)
 *                    load: { kind, value?, rm_reps? (percent_rm), text?, text_translations? (free) }
 *                    women?: { reps?, time_s?, distance_m?, calories?, kg? }
 *                    rpe?, rir?, rest_s? }
 *
 * The CrossFit additions (spec 2026-12-23 §5.2):
 *   max     "as many as you can" of something: alone (to the end of the block's clock), beside
 *           `time_s` (2 min bike for calories), or max: reps beside `reps` ("5+").
 *   women   the second number of a pair ("60/42.5 kg", "20/15 cal"): only for a value the set
 *           itself has. Which one a person used is said when it is logged — never guessed.
 *   once    in a formatted block: this row is done once, before the first round (`start`, a
 *           buy-in) or after the last one (`end`, a finisher). See server/workout/blocks.ts.
 *
 * How hard, in the person's own numbers (spec 2026-11-23 §4.2): `zone` (1–5 — or, on input, the
 * plain word `level: very_easy | easy | moderate | hard | max`, stored as the number),
 * `percent_ftp`, `percent_max_hr` and `percent_rm` are RELATIVE asks the coach script resolves per
 * person (server/coach/guide.ts); `watts` and `kg` are absolute.
 *
 * normalizePrescription() is the ONE validator (create, replace-rows, duplicate, later /api/v1).
 * Unknown keys are dropped; numbers are coerced from finite JSON numbers only (never strings).
 */

import { isZone, zoneOfLevel } from '../ability/zones.js'
import { normalizeTextTranslations, type TextTranslations } from '../lib/translations.js'

export const LOAD_KINDS = ['kg', 'percent_rm', 'percent_top_set', 'rpe', 'rir', 'bodyweight', 'percent_max_hr', 'zone', 'watts', 'percent_ftp', 'free'] as const
export type LoadKind = (typeof LOAD_KINDS)[number]

/** Load kinds that carry a numeric value. bodyweight has none; free carries text. */
export const VALUE_LOAD_KINDS: readonly LoadKind[] = ['kg', 'percent_rm', 'percent_top_set', 'rpe', 'rir', 'percent_max_hr', 'zone', 'watts', 'percent_ftp']

export const PRESCRIPTION_LIMITS = {
  setsMax: 50,
  repsMax: 999,
  timeSMax: 36_000,
  distanceMMax: 1_000_000,
  caloriesMax: 9_999,
  restSMax: 1_800,
  kgMax: 1_000,
  percentMax: 200,
  wattsMax: 2_000,
  percentFtpMax: 300,
  rmRepsMax: 20,
  rpeMin: 1,
  rpeMax: 10,
  rirMax: 10,
  tempoMax: 12,
  notesMax: 1_000,
  freeTextMax: 80,
} as const

export interface Load {
  kind: LoadKind
  /** kg / % / rpe / rir / zone (1–5) / watts value — absent for bodyweight and free. A zone always has one. */
  value?: number
  /** percent_rm only: which RM the percentage refers to (1 = 1RM, 3 = 3RM). Default 1. */
  rm_reps?: number
  /** free only: what the athlete reads ("tungt", "valfri vikt"). */
  text?: string
  /** free only: `text` in other languages. */
  text_translations?: TextTranslations
}

export const MAX_KINDS = ['reps', 'calories', 'distance_m'] as const
export type MaxKind = (typeof MAX_KINDS)[number]

export const ONCE_KINDS = ['start', 'end'] as const
export type OnceKind = (typeof ONCE_KINDS)[number]

/** The second number of a pair; each key only beside the same value on the set (`kg` = a kg load's value). */
export interface WomenTarget {
  reps?: number
  time_s?: number
  distance_m?: number
  calories?: number
  kg?: number
}

export interface SetTarget {
  reps?: number
  reps_range?: { min: number; max: number }
  time_s?: number
  distance_m?: number
  calories?: number
  /** As many as possible of this — alone, beside time_s, or (reps) beside reps. */
  max?: MaxKind
  women?: WomenTarget
  load: Load
  rpe?: number
  rir?: number
  rest_s?: number
}

export interface Prescription {
  sets: SetTarget[]
  rest_s?: number
  tempo?: string
  notes?: string
  /** `notes` in other languages — `notes` itself is the original (Swedish). */
  notes_translations?: TextTranslations
  /** In a formatted block: done once, before the first round or after the last. */
  once?: OnceKind
}

export type PrescriptionResult = { ok: true; value: Prescription } | { ok: false; error: string }

const TEMPO_RE = /^[0-9xX-]{1,12}$/

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

/** A finite JSON number (never a numeric string) — the client sends numbers. */
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function intIn(v: unknown, min: number, max: number): number | null {
  const n = num(v)
  if (n === null || !Number.isInteger(n) || n < min || n > max) return null
  return n
}

/** Non-negative decimal with at most 2 decimals, within [min, max]. */
function dec(v: unknown, min: number, max: number): number | null {
  const n = num(v)
  if (n === null || n < min || n > max) return null
  return Math.round(n * 100) / 100
}

function normalizeLoad(v: unknown): { ok: true; value: Load } | { ok: false; error: string } {
  if (!isObj(v)) return { ok: false, error: 'invalid_load' }
  const kind = v.kind
  if (typeof kind !== 'string' || !(LOAD_KINDS as readonly string[]).includes(kind)) return { ok: false, error: 'invalid_load' }
  const k = kind as LoadKind
  const out: Load = { kind: k }
  switch (k) {
    case 'kg': {
      if (v.value !== undefined && v.value !== null) {
        const n = dec(v.value, 0, PRESCRIPTION_LIMITS.kgMax)
        if (n === null) return { ok: false, error: 'invalid_load' }
        out.value = n
      }
      break
    }
    case 'percent_rm':
    case 'percent_top_set':
    case 'percent_max_hr': {
      if (v.value !== undefined && v.value !== null) {
        const n = dec(v.value, 0, PRESCRIPTION_LIMITS.percentMax)
        if (n === null) return { ok: false, error: 'invalid_load' }
        out.value = n
      }
      if (k === 'percent_rm') {
        const rm = v.rm_reps === undefined || v.rm_reps === null ? 1 : intIn(v.rm_reps, 1, PRESCRIPTION_LIMITS.rmRepsMax)
        if (rm === null) return { ok: false, error: 'invalid_load' }
        out.rm_reps = rm
      }
      break
    }
    case 'rpe': {
      if (v.value !== undefined && v.value !== null) {
        const n = rpe(v.value)
        if (n === null) return { ok: false, error: 'invalid_load' }
        out.value = n
      }
      break
    }
    case 'rir': {
      if (v.value !== undefined && v.value !== null) {
        const n = intIn(v.value, 0, PRESCRIPTION_LIMITS.rirMax)
        if (n === null) return { ok: false, error: 'invalid_load' }
        out.value = n
      }
      break
    }
    case 'zone': {
      // Input alias: { kind: 'zone', level: 'easy' } is stored as value 2. A zone without either says nothing → refused.
      const hasValue = v.value !== undefined && v.value !== null
      const hasLevel = v.level !== undefined && v.level !== null
      const zone = hasValue ? (isZone(v.value) ? v.value : null) : zoneOfLevel(v.level)
      if (zone === null || (hasValue && hasLevel && zoneOfLevel(v.level) !== zone)) return { ok: false, error: 'invalid_load' }
      out.value = zone
      break
    }
    case 'watts':
    case 'percent_ftp': {
      if (v.value !== undefined && v.value !== null) {
        const n = dec(v.value, 1, k === 'watts' ? PRESCRIPTION_LIMITS.wattsMax : PRESCRIPTION_LIMITS.percentFtpMax)
        if (n === null) return { ok: false, error: 'invalid_load' }
        out.value = n
      }
      break
    }
    case 'bodyweight':
      break
    case 'free': {
      if (v.text !== undefined && v.text !== null) {
        if (typeof v.text !== 'string') return { ok: false, error: 'invalid_load' }
        const t = v.text.trim()
        if (t.length > PRESCRIPTION_LIMITS.freeTextMax) return { ok: false, error: 'invalid_load' }
        if (t.length > 0) out.text = t
      }
      const tr = normalizeTextTranslations(v.text_translations, PRESCRIPTION_LIMITS.freeTextMax)
      if (!tr.ok || (tr.value && !out.text)) return { ok: false, error: 'invalid_text_translations' }
      if (tr.value) out.text_translations = tr.value
      break
    }
  }
  return { ok: true, value: out }
}

/** RPE 1–10 in halves (6, 6.5, 7 …). */
function rpe(v: unknown): number | null {
  const n = num(v)
  if (n === null || n < PRESCRIPTION_LIMITS.rpeMin || n > PRESCRIPTION_LIMITS.rpeMax) return null
  return Number.isInteger(n * 2) ? n : null
}

const WOMEN_KEYS = ['reps', 'time_s', 'distance_m', 'calories', 'kg'] as const

/** The second number of a pair — null when a key has no first number beside it, or is not a valid value. */
function normalizeWomen(v: unknown, set: SetTarget): WomenTarget | null {
  if (!isObj(v)) return null
  const out: WomenTarget = {}
  for (const k of WOMEN_KEYS) {
    if (v[k] === undefined || v[k] === null) continue
    const n = k === 'kg' ? dec(v.kg, 0, PRESCRIPTION_LIMITS.kgMax)
      : intIn(v[k], 1, k === 'reps' ? PRESCRIPTION_LIMITS.repsMax : k === 'time_s' ? PRESCRIPTION_LIMITS.timeSMax : k === 'distance_m' ? PRESCRIPTION_LIMITS.distanceMMax : PRESCRIPTION_LIMITS.caloriesMax)
    const first = k === 'kg' ? (set.load.kind === 'kg' ? set.load.value : undefined) : set[k]
    if (n === null || first === undefined) return null
    if (n !== first) out[k] = n
  }
  return out
}

function normalizeSet(v: unknown): { ok: true; value: SetTarget } | { ok: false; error: string } {
  if (!isObj(v)) return { ok: false, error: 'invalid_set_target' }
  const present = (['reps', 'reps_range', 'time_s', 'distance_m', 'calories'] as const).filter((k) => v[k] !== undefined && v[k] !== null)
  const max = v.max === undefined || v.max === null ? null : v.max
  if (max !== null && !(MAX_KINDS as readonly unknown[]).includes(max)) return { ok: false, error: 'invalid_set_target' }
  if (present.length > 1 || (present.length === 0 && max === null)) return { ok: false, error: 'invalid_set_target' }
  // "as many as you can" goes alone, with a time, or — "5+" — reps with max: reps
  if (max !== null && present.length === 1 && present[0] !== 'time_s' && !(present[0] === 'reps' && max === 'reps')) return { ok: false, error: 'invalid_set_target' }
  const load = normalizeLoad(v.load ?? { kind: 'free' })
  if (!load.ok) return load
  const out: SetTarget = { load: load.value }
  switch (present[0]) {
    case 'reps': {
      const n = intIn(v.reps, 1, PRESCRIPTION_LIMITS.repsMax)
      if (n === null) return { ok: false, error: 'invalid_set_target' }
      out.reps = n
      break
    }
    case 'reps_range': {
      const r = v.reps_range
      if (!isObj(r)) return { ok: false, error: 'invalid_set_target' }
      const min = intIn(r.min, 1, PRESCRIPTION_LIMITS.repsMax)
      const max = intIn(r.max, 1, PRESCRIPTION_LIMITS.repsMax)
      if (min === null || max === null || min > max) return { ok: false, error: 'invalid_set_target' }
      out.reps_range = { min, max }
      break
    }
    case 'time_s': {
      const n = intIn(v.time_s, 1, PRESCRIPTION_LIMITS.timeSMax)
      if (n === null) return { ok: false, error: 'invalid_set_target' }
      out.time_s = n
      break
    }
    case 'distance_m': {
      const n = intIn(v.distance_m, 1, PRESCRIPTION_LIMITS.distanceMMax)
      if (n === null) return { ok: false, error: 'invalid_set_target' }
      out.distance_m = n
      break
    }
    case 'calories': {
      const n = intIn(v.calories, 1, PRESCRIPTION_LIMITS.caloriesMax)
      if (n === null) return { ok: false, error: 'invalid_set_target' }
      out.calories = n
      break
    }
  }
  if (max !== null) out.max = max as MaxKind
  if (v.women !== undefined && v.women !== null) {
    const w = normalizeWomen(v.women, out)
    if (!w) return { ok: false, error: 'invalid_women' }
    if (Object.keys(w).length > 0) out.women = w
  }
  if (v.rpe !== undefined && v.rpe !== null) {
    const n = rpe(v.rpe)
    if (n === null) return { ok: false, error: 'invalid_rpe' }
    out.rpe = n
  }
  if (v.rir !== undefined && v.rir !== null) {
    const n = intIn(v.rir, 0, PRESCRIPTION_LIMITS.rirMax)
    if (n === null) return { ok: false, error: 'invalid_rir' }
    out.rir = n
  }
  if (v.rest_s !== undefined && v.rest_s !== null) {
    const n = intIn(v.rest_s, 0, PRESCRIPTION_LIMITS.restSMax)
    if (n === null) return { ok: false, error: 'invalid_rest' }
    out.rest_s = n
  }
  return { ok: true, value: out }
}

/** The ONE prescription validator. A prescription without at least one set is refused. */
export function normalizePrescription(v: unknown): PrescriptionResult {
  if (!isObj(v)) return { ok: false, error: 'invalid_sets' }
  if (!Array.isArray(v.sets) || v.sets.length === 0 || v.sets.length > PRESCRIPTION_LIMITS.setsMax) return { ok: false, error: 'invalid_sets' }
  const sets: SetTarget[] = []
  for (const s of v.sets) {
    const r = normalizeSet(s)
    if (!r.ok) return r
    sets.push(r.value)
  }
  const out: Prescription = { sets }
  if (v.rest_s !== undefined && v.rest_s !== null) {
    const n = intIn(v.rest_s, 0, PRESCRIPTION_LIMITS.restSMax)
    if (n === null) return { ok: false, error: 'invalid_rest' }
    out.rest_s = n
  }
  if (v.tempo !== undefined && v.tempo !== null) {
    if (typeof v.tempo !== 'string') return { ok: false, error: 'invalid_tempo' }
    const t = v.tempo.trim()
    if (t.length > 0) {
      if (!TEMPO_RE.test(t)) return { ok: false, error: 'invalid_tempo' }
      out.tempo = t
    }
  }
  if (v.notes !== undefined && v.notes !== null) {
    if (typeof v.notes !== 'string') return { ok: false, error: 'invalid_notes' }
    const t = v.notes.trim()
    if (t.length > PRESCRIPTION_LIMITS.notesMax) return { ok: false, error: 'invalid_notes' }
    if (t.length > 0) out.notes = t
  }
  const tr = normalizeTextTranslations(v.notes_translations, PRESCRIPTION_LIMITS.notesMax)
  if (!tr.ok || (tr.value && !out.notes)) return { ok: false, error: 'invalid_text_translations' }
  if (tr.value) out.notes_translations = tr.value
  if (v.once !== undefined && v.once !== null) {
    if (!(ONCE_KINDS as readonly unknown[]).includes(v.once)) return { ok: false, error: 'invalid_once' }
    out.once = v.once as OnceKind
  }
  return { ok: true, value: out }
}
