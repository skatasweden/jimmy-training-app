/**
 * Abilities — what an account can do (spec 2026-11-23 §4.1). THE closed list of metrics with unit
 * and range, the input validation for writes, and the compact shape (`EffectiveAbilities`) the
 * coach script and a session snapshot carry. Pure — no DB. The DB CHECK on
 * athlete_abilities.metric mirrors ABILITY_METRICS; the ranges live only here.
 */
import { ONE_RM_FORMULAS, ONE_RM_REPS_MAX, estimateOneRm, type OneRmFormula } from './formulas.js'

export const ABILITY_METRICS = ['one_rm_kg', 'max_hr_bpm', 'ftp_w', 'threshold_pace_s_per_km', 'vo2max', 'body_weight_kg'] as const
export type AbilityMetric = (typeof ABILITY_METRICS)[number]

/** The metrics a person has ONE value of (everything except the per-exercise 1RM). */
export const PERSON_METRICS = ['max_hr_bpm', 'ftp_w', 'threshold_pace_s_per_km', 'vo2max', 'body_weight_kg'] as const
export type PersonMetric = (typeof PERSON_METRICS)[number]

export interface MetricSpec {
  unit: string
  min: number
  max: number
  /** Decimals kept (a value is rounded to this, never refused for precision). */
  decimals: number
  /** What the value is used for — read by the onboarding and the API docs. */
  used_for: string
}

export const METRIC_SPECS: Record<AbilityMetric, MetricSpec> = {
  one_rm_kg: { unit: 'kg', min: 1, max: 1000, decimals: 2, used_for: 'percent_rm loads → kilos' },
  max_hr_bpm: { unit: 'beats/min', min: 80, max: 240, decimals: 0, used_for: 'zones and percent_max_hr → beats/min' },
  ftp_w: { unit: 'watts', min: 30, max: 700, decimals: 0, used_for: 'zones and percent_ftp → watts' },
  threshold_pace_s_per_km: { unit: 's/km', min: 120, max: 900, decimals: 0, used_for: 'zones → pace' },
  vo2max: { unit: 'ml/kg/min', min: 10, max: 100, decimals: 1, used_for: 'kept and shown' },
  body_weight_kg: { unit: 'kg', min: 20, max: 300, decimals: 1, used_for: 'kept and shown (W/kg)' },
}

export const ABILITY_SOURCES = ['entered', 'from_set'] as const
export type AbilitySource = (typeof ABILITY_SOURCES)[number]

export const ABILITY_NOTE_MAX = 280

/** Client-writable on PUT …/metrics/:metric and PUT …/exercises/:exerciseId. */
export const METRIC_FIELDS = ['value', 'measured_on', 'note'] as const
export const EXERCISE_MAX_FIELDS = ['one_rm_kg', 'from_set', 'measured_on', 'note'] as const

export function isAbilityMetric(v: unknown): v is AbilityMetric {
  return typeof v === 'string' && (ABILITY_METRICS as readonly string[]).includes(v)
}

export function isPersonMetric(v: unknown): v is PersonMetric {
  return typeof v === 'string' && (PERSON_METRICS as readonly string[]).includes(v)
}

/** The 1RM the kilos of a percentage are worked out from. */
export interface OneRmInUse {
  value: number
  /** Always `entered` since 1.12.0; `estimated` is found in sessions started before that. */
  source: 'entered' | 'estimated'
  /** The person chose a lighter start: `value` is their max lowered for a while (absent otherwise). */
  lighter_start?: true
}

/**
 * What the coach script needs of a person, and what a session freezes at start: the three
 * abilities zones and percentages convert through, and the approved 1RM per exercise. A missing
 * key = the person has not got that ability.
 */
export interface EffectiveAbilities {
  max_hr_bpm?: number
  ftp_w?: number
  threshold_pace_s_per_km?: number
  /** exercise id → the 1RM in use. */
  one_rm_kg?: Record<string, OneRmInUse>
  /** The person's own zone ranges ('1'–'5' → measure → range), used instead of the worked-out ones. */
  own_zones?: OwnZones
}

import type { OwnZones } from './zones.js'

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string }

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

function round(n: number, decimals: number): number {
  const f = 10 ** decimals
  return Math.round(n * f) / f
}

/** A finite JSON number inside the metric's range, rounded to its decimals. */
export function normalizeMetricValue(metric: AbilityMetric, raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  const spec = METRIC_SPECS[metric]
  const n = round(raw, spec.decimals)
  return n >= spec.min && n <= spec.max ? n : null
}

/** `YYYY-MM-DD`, a real calendar day. Missing → null. */
function normalizeMeasuredOn(raw: unknown): Validation<string | null> {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  const m = typeof raw === 'string' ? ISO_DATE.exec(raw) : null
  if (!m) return { ok: false, error: 'invalid_measured_on' }
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return { ok: false, error: 'invalid_measured_on' }
  return { ok: true, value: raw as string }
}

function normalizeNote(raw: unknown): Validation<string | null> {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  if (typeof raw !== 'string') return { ok: false, error: 'invalid_note' }
  const t = raw.trim()
  if (t.length > ABILITY_NOTE_MAX) return { ok: false, error: 'invalid_note' }
  return { ok: true, value: t.length === 0 ? null : t }
}

/** The columns one write stores (besides the keys). */
export interface AbilityWrite {
  value: number
  source: AbilitySource
  basis: { weight_kg: number; reps: number; formula: OneRmFormula } | null
  measured_on: string | null
  note: string | null
}

/** Body of PUT …/metrics/:metric, already copied through METRIC_FIELDS. */
export function normalizeMetricInput(metric: PersonMetric, body: Record<string, unknown>): Validation<AbilityWrite> {
  const value = normalizeMetricValue(metric, body.value)
  if (value === null) return { ok: false, error: 'invalid_value' }
  const measured = normalizeMeasuredOn(body.measured_on)
  if (!measured.ok) return measured
  const note = normalizeNote(body.note)
  if (!note.ok) return note
  return { ok: true, value: { value, source: 'entered', basis: null, measured_on: measured.value, note: note.value } }
}

/**
 * Body of PUT …/exercises/:exerciseId, already copied through EXERCISE_MAX_FIELDS. Exactly one of
 * `one_rm_kg` (the max itself) or `from_set { weight_kg, reps, formula? }` (a heavy set — the
 * server does the formula; reps 1–12).
 */
export function normalizeExerciseMaxInput(body: Record<string, unknown>): Validation<AbilityWrite> {
  const hasMax = body.one_rm_kg !== undefined && body.one_rm_kg !== null
  const hasSet = body.from_set !== undefined && body.from_set !== null
  if (hasMax === hasSet) return { ok: false, error: 'invalid_body' }
  const measured = normalizeMeasuredOn(body.measured_on)
  if (!measured.ok) return measured
  const note = normalizeNote(body.note)
  if (!note.ok) return note
  if (hasMax) {
    const value = normalizeMetricValue('one_rm_kg', body.one_rm_kg)
    if (value === null) return { ok: false, error: 'invalid_value' }
    return { ok: true, value: { value, source: 'entered', basis: null, measured_on: measured.value, note: note.value } }
  }
  const s = body.from_set
  if (!s || typeof s !== 'object' || Array.isArray(s)) return { ok: false, error: 'invalid_from_set' }
  const set = s as Record<string, unknown>
  const weight = normalizeMetricValue('one_rm_kg', set.weight_kg)
  const reps = typeof set.reps === 'number' && Number.isInteger(set.reps) && set.reps >= 1 && set.reps <= ONE_RM_REPS_MAX ? set.reps : null
  const formula = set.formula === undefined || set.formula === null ? 'epley' : set.formula
  if (weight === null || reps === null || typeof formula !== 'string' || !(ONE_RM_FORMULAS as readonly string[]).includes(formula)) return { ok: false, error: 'invalid_from_set' }
  const estimate = estimateOneRm(weight, reps, formula as OneRmFormula)
  const value = estimate === null ? null : normalizeMetricValue('one_rm_kg', estimate)
  if (value === null) return { ok: false, error: 'invalid_from_set' }
  return { ok: true, value: { value, source: 'from_set', basis: { weight_kg: weight, reps, formula: formula as OneRmFormula }, measured_on: measured.value, note: note.value } }
}
