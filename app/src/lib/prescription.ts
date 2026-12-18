/**
 * Prescription helpers for the builder (frontend only — the server's `normalizePrescription` is
 * the authority). The builder edits a `RowDraft`: ONE target kind and ONE load kind per row, N
 * sets that are either uniform (one template set) or varied per set (values only). `rowFromDraft`
 * expands that into the API's per-set schema; `draftFromRow` folds an API row back. A
 * prescription the builder cannot express — sets that do not share one target kind and one load
 * kind, e.g. written by an AI through the API as "20 min @ 75 % of max HR, 45 s @ max" — is kept
 * as it is stored (`RowDraft.raw`): shown with its real summary, sent back untouched by every
 * save, and only rewritten when the coach explicitly starts the row over (`rewriteDraft`). A zone
 * read as a percentage, or metres as seconds, would otherwise be saved without anybody touching it.
 */
import i18n from '@/locales'
import type { LoadType } from '@/hooks/useExercises'
import { formatNumber } from '@/lib/number'
import { levelOfZone, type LoadKind, type Prescription, type SetTarget, type WorkoutRow, type WorkoutRowInput } from '@/hooks/useWorkouts'

export type TargetKind = 'reps' | 'reps_range' | 'time_s' | 'distance_m'
export const TARGET_KINDS: readonly TargetKind[] = ['reps', 'reps_range', 'time_s', 'distance_m']

/** Load kinds that carry a typed number in the editor (a `zone` carries one too, but it is picked as a level chip). */
export const VALUE_LOAD_KINDS: readonly LoadKind[] = ['kg', 'percent_rm', 'percent_top_set', 'rpe', 'rir', 'percent_max_hr', 'watts', 'percent_ftp']

/** The zone a freshly chosen `zone` load starts on: 2 = easy. The server refuses a zone without a number. */
export const DEFAULT_ZONE = 2

/** The zone (1–5) a set's load string stands for; anything else (empty, kilos left over from another kind) is the default. */
export function zoneOfDraft(load: string): number {
  const n = Number(load.trim())
  return levelOfZone(n) ? n : DEFAULT_ZONE
}

/** One set as edited: strings so inputs can be empty while typing. */
export interface SetDraft {
  value: string
  /** reps_range only: the upper bound (value = lower). */
  max: string
  load: string
  rpe: string
  rir: string
  /** The rest after this set in seconds; '' = the row's rest (`RowDraft.rest_s`). Written by the API for intervals. */
  rest: string
}

export interface RowDraft {
  /** Local list key: the server row id, or a temporary key for new rows. */
  key: string
  id?: string
  exercise_id: string
  exercise: { name: string; load_type: LoadType; deleted: boolean } | null
  superset_group: string
  target_kind: TargetKind
  load_kind: LoadKind
  rm_reps: string
  load_text: string
  set_count: number
  uniform: boolean
  /** Always `set_count` long; when `uniform`, index 0 is the template. */
  sets: SetDraft[]
  rest_s: string
  tempo: string
  notes: string
  /**
   * Set when the stored prescription cannot be expressed as ONE target kind and ONE load kind
   * (isExpressible): the prescription as the server gave it. While set, the row is read-only in
   * the builder and `prescriptionFromDraft` answers it untouched.
   */
  raw?: Prescription
}

export const emptySet = (): SetDraft => ({ value: '', max: '', load: '', rpe: '', rir: '', rest: '' })

let tempSeq = 0
export const tempKey = () => `new-${++tempSeq}-${Math.random().toString(36).slice(2, 8)}`

/** Sensible defaults per exercise load type. */
export function defaultsFor(loadType: LoadType): { target_kind: TargetKind; load_kind: LoadKind } {
  switch (loadType) {
    case 'weight': return { target_kind: 'reps', load_kind: 'kg' }
    case 'bodyweight': return { target_kind: 'reps', load_kind: 'bodyweight' }
    case 'time': return { target_kind: 'time_s', load_kind: 'free' }
    case 'distance': return { target_kind: 'distance_m', load_kind: 'free' }
    case 'reps_only': return { target_kind: 'reps', load_kind: 'bodyweight' }
  }
}

export function newDraft(exercise: { id: string; name: string; load_type: LoadType }): RowDraft {
  const d = defaultsFor(exercise.load_type)
  return {
    key: tempKey(),
    exercise_id: exercise.id,
    exercise: { name: exercise.name, load_type: exercise.load_type, deleted: false },
    superset_group: '',
    target_kind: d.target_kind,
    load_kind: d.load_kind,
    rm_reps: '1',
    load_text: '',
    set_count: 3,
    uniform: true,
    sets: [emptySet(), emptySet(), emptySet()],
    rest_s: '',
    tempo: '',
    notes: '',
  }
}

const str = (n: number | undefined) => (n === undefined || n === null ? '' : String(n))

function targetOf(s: SetTarget): { kind: TargetKind; value: string; max: string } {
  if (s.reps !== undefined) return { kind: 'reps', value: str(s.reps), max: '' }
  if (s.reps_range) return { kind: 'reps_range', value: str(s.reps_range.min), max: str(s.reps_range.max) }
  if (s.time_s !== undefined) return { kind: 'time_s', value: str(s.time_s), max: '' }
  return { kind: 'distance_m', value: str(s.distance_m), max: '' }
}

function setDraftOf(s: SetTarget): SetDraft {
  const t = targetOf(s)
  return { value: t.value, max: t.max, load: str(s.load?.value), rpe: str(s.rpe), rir: str(s.rir), rest: str(s.rest_s) }
}

const sameSet = (a: SetDraft, b: SetDraft) => a.value === b.value && a.max === b.max && a.load === b.load && a.rpe === b.rpe && a.rir === b.rir && a.rest === b.rest

/**
 * Can the builder's row model hold this prescription without changing it? Every set must share the
 * first set's target kind and load kind — and, where the row has ONE field for it, the same
 * `rm_reps` (percent_rm) and the same text (free).
 */
export function isExpressible(p: Prescription): boolean {
  const first = p.sets[0]
  if (!first) return true
  const kind = targetOf(first).kind
  const load = first.load ?? { kind: 'free' as const }
  return p.sets.every((s) => {
    const l = s.load ?? { kind: 'free' as const }
    return targetOf(s).kind === kind && l.kind === load.kind && (l.rm_reps ?? 1) === (load.rm_reps ?? 1) && (l.text ?? '') === (load.text ?? '')
  })
}

export function draftFromRow(row: WorkoutRow): RowDraft {
  const p = row.prescription
  const first = p.sets[0]
  const t = targetOf(first)
  const sets = p.sets.map(setDraftOf)
  const uniform = sets.every((s) => sameSet(s, sets[0]))
  return {
    key: row.id,
    id: row.id,
    exercise_id: row.exercise_id,
    exercise: row.exercise ? { name: row.exercise.name, load_type: row.exercise.load_type, deleted: row.exercise.deleted } : null,
    superset_group: row.superset_group ?? '',
    target_kind: t.kind,
    load_kind: first.load?.kind ?? 'free',
    rm_reps: str(first.load?.rm_reps ?? (first.load?.kind === 'percent_rm' ? 1 : undefined)) || '1',
    load_text: first.load?.text ?? '',
    set_count: sets.length,
    uniform,
    sets,
    rest_s: str(p.rest_s),
    tempo: p.tempo ?? '',
    notes: p.notes ?? '',
    ...(isExpressible(p) ? {} : { raw: p }),
  }
}

/**
 * Start a row the builder cannot express over, from its first set: every set becomes the first
 * one (same target, same load), so what the editor then shows is what will be saved. The row's
 * rest, tempo and notes stay.
 */
export function rewriteDraft(d: RowDraft): RowDraft {
  const { raw: _raw, ...rest } = d
  const first = d.sets[0] ?? emptySet()
  return { ...rest, uniform: true, sets: Array.from({ length: Math.max(d.set_count, 1) }, () => ({ ...first })) }
}

/** Parses a decimal typed with comma or dot; NaN → undefined. */
function num(s: string): number | undefined {
  const t = s.trim().replace(',', '.')
  if (!t) return undefined
  const n = Number(t)
  return Number.isFinite(n) ? n : undefined
}
function int(s: string): number | undefined {
  const n = num(s)
  return n === undefined ? undefined : Math.round(n)
}

/** Sets used for saving: the template N times when uniform, else the per-set list. */
export function effectiveSets(d: RowDraft): SetDraft[] {
  if (d.uniform) return Array.from({ length: d.set_count }, () => d.sets[0] ?? emptySet())
  return d.sets.slice(0, d.set_count)
}

/** The longest rest the server takes, after a set or a row (server PRESCRIPTION_LIMITS.restSMax). */
export const REST_S_MAX = 1800

/** '' is "not given"; anything else must be a whole number of seconds 0–REST_S_MAX. */
function restOk(s: string): boolean {
  const t = s.trim()
  if (!t) return true
  if (!/^\d+$/.test(t)) return false
  return Number(t) <= REST_S_MAX
}

/** First error key (workouts:errors.*) or null. Every used set needs a target value; a range needs max ≥ min; a rest is 0–1800 s. */
export function validateDraft(d: RowDraft): string | null {
  if (d.raw) return null // stored as it is — the server already accepted it
  if (d.set_count < 1) return 'setsRequired'
  if (!restOk(d.rest_s)) return 'restInvalid'
  for (const s of effectiveSets(d)) {
    if (!restOk(s.rest)) return 'restInvalid'
    const v = int(s.value)
    if (v === undefined || v < 1) return 'targetRequired'
    if (d.target_kind === 'reps_range') {
      const m = int(s.max)
      if (m === undefined || m < v) return 'rangeInvalid'
    }
  }
  return null
}

function loadOf(d: RowDraft, s: SetDraft): SetTarget['load'] {
  const load: SetTarget['load'] = { kind: d.load_kind }
  if (d.load_kind === 'zone') load.value = zoneOfDraft(s.load)
  else if (VALUE_LOAD_KINDS.includes(d.load_kind)) {
    const v = num(s.load)
    if (v !== undefined) load.value = v
  }
  if (d.load_kind === 'percent_rm') load.rm_reps = int(d.rm_reps) ?? 1
  if (d.load_kind === 'free' && d.load_text.trim()) load.text = d.load_text.trim()
  return load
}

export function prescriptionFromDraft(d: RowDraft): Prescription {
  if (d.raw) return d.raw
  const sets: SetTarget[] = effectiveSets(d).map((s) => {
    const set: SetTarget = { load: loadOf(d, s) }
    const v = int(s.value) ?? 1
    switch (d.target_kind) {
      case 'reps': set.reps = v; break
      case 'reps_range': set.reps_range = { min: v, max: int(s.max) ?? v }; break
      case 'time_s': set.time_s = v; break
      case 'distance_m': set.distance_m = v; break
    }
    const rpe = num(s.rpe)
    if (rpe !== undefined) set.rpe = rpe
    const rir = int(s.rir)
    if (rir !== undefined) set.rir = rir
    const rest = int(s.rest)
    if (rest !== undefined) set.rest_s = rest
    return set
  })
  const p: Prescription = { sets }
  const rest = int(d.rest_s)
  if (rest !== undefined) p.rest_s = rest
  if (d.tempo.trim()) p.tempo = d.tempo.trim()
  if (d.notes.trim()) p.notes = d.notes.trim()
  return p
}

export function rowFromDraft(d: RowDraft): WorkoutRowInput {
  const row: WorkoutRowInput = { exercise_id: d.exercise_id, superset_group: d.superset_group.trim() || null, prescription: prescriptionFromDraft(d) }
  if (d.id) row.id = d.id
  return row
}

/**
 * Superset labels per row: rows sharing a group get "A1", "A2", …; others get null. Same order as
 * the list. A group typed with a digit at the end is separated from the row number ("A2-1"), so a
 * label never reads as another group's.
 */
export function supersetLabels(groups: Array<string | null | undefined>): Array<string | null> {
  const seen = new Map<string, number>()
  return groups.map((g) => {
    const key = (g ?? '').trim().toUpperCase()
    if (!key) return null
    const n = (seen.get(key) ?? 0) + 1
    seen.set(key, n)
    return /\d$/.test(key) ? `${key}-${n}` : `${key}${n}`
  })
}

type T = (key: string, opts?: Record<string, unknown>) => string

export function fmtTarget(s: SetTarget, t: T): string {
  if (s.reps !== undefined) return String(s.reps)
  if (s.reps_range) return `${s.reps_range.min}–${s.reps_range.max}`
  // whole minutes read as minutes ("5 min"); anything else stays in seconds ("90 s")
  if (s.time_s !== undefined) return s.time_s >= 120 && s.time_s % 60 === 0 ? t('workouts:summary.minutes', { n: s.time_s / 60 }) : t('workouts:summary.seconds', { n: s.time_s })
  if (s.distance_m !== undefined) return t('workouts:summary.meters', { n: s.distance_m })
  return '?'
}

/** A load value the way the reader writes numbers: "82,5" in Swedish, "82.5" in English — like the guide chips beside it. */
const fmtValue = (n: number) => formatNumber(n, i18n.language)

export function fmtLoad(l: SetTarget['load'], t: T): string | null {
  const n = l.value !== undefined ? fmtValue(l.value) : undefined
  switch (l.kind) {
    case 'kg': return n !== undefined ? `${n} kg` : null
    case 'percent_rm': return n !== undefined ? t('workouts:summary.percentRm', { n, rm: l.rm_reps ?? 1 }) : null
    case 'percent_top_set': return n !== undefined ? t('workouts:summary.percentTopSet', { n }) : null
    case 'percent_max_hr': return n !== undefined ? t('workouts:summary.percentMaxHr', { n }) : null
    case 'rpe': return n !== undefined ? `RPE ${n}` : 'RPE'
    case 'rir': return n !== undefined ? `RIR ${n}` : 'RIR'
    case 'bodyweight': return t('workouts:load.bodyweight')
    // a zone reads as its level word: "Lätt", "Hårt" — the person's own numbers come from the coach script's guide
    case 'zone': { const level = levelOfZone(l.value); return level ? t(`workouts:zone.${level}`) : null }
    case 'watts': return n !== undefined ? t('workouts:summary.watts', { n }) : null
    case 'percent_ftp': return n !== undefined ? t('workouts:summary.percentFtp', { n }) : null
    case 'free': return l.text ?? null
  }
}

/**
 * Sets that repeat as a block — "5 min easy, 30 s hard" six times over — as the block and how many
 * times it runs: `{ times: 6, block: ['5 min @ Lätt', '30 s @ Hårt'] }`. null when the sets are all
 * the same or do not repeat.
 */
function repeatingBlock(lines: string[]): { times: number; block: string[] } | null {
  const n = lines.length
  for (let size = 2; size <= n / 2; size++) {
    if (n % size !== 0) continue
    if (lines.every((line, i) => line === lines[i % size])) return { times: n / size, block: lines.slice(0, size) }
  }
  return null
}

/** The sets and their targets without the load: "4 × 6", "3 × 45 s", "8/8/6", "6 × (5 min + 30 s)" — for a narrow card. */
export function summarizeTargets(p: Prescription, t: T): string {
  const sets = p.sets ?? []
  if (sets.length === 0) return ''
  const targets = sets.map((s) => fmtTarget(s, t))
  if (targets.every((x) => x === targets[0])) return `${sets.length} × ${targets[0]}`
  const repeat = repeatingBlock(targets)
  return repeat ? `${repeat.times} × (${repeat.block.join(' + ')})` : targets.join('/')
}

/** One-line summary: "3 × 8 @ 80 kg · RIR 2 · vila 90 s"; varied sets → "8/8/6 @ 80/80/85 kg"; a repeating block → "6 × (5 min @ Lätt + 30 s @ Hårt) · utan vila". */
export function summarizePrescription(p: Prescription, t: T): string {
  if (!p.sets || p.sets.length === 0) return ''
  const targets = p.sets.map((s) => fmtTarget(s, t))
  const loads = p.sets.map((s) => fmtLoad(s.load, t))
  const uniformTargets = targets.every((x) => x === targets[0])
  const uniformLoads = loads.every((x) => x === loads[0])
  const parts: string[] = []
  const repeat = uniformTargets && uniformLoads ? null : repeatingBlock(targets.map((target, i) => (loads[i] ? `${target} @ ${loads[i]}` : target)))
  parts.push(repeat ? `${repeat.times} × (${repeat.block.join(' + ')})` : uniformTargets ? `${p.sets.length} × ${targets[0]}` : targets.join('/'))
  if (repeat) {
    // the block already carries each set's load
  } else if (uniformLoads) {
    if (loads[0]) parts[0] += ` @ ${loads[0]}`
  } else {
    // same kind, different values → print the kind once ("80/80/85 kg", "RIR 2/2/1", "70/75 % av 3RM")
    const first = p.sets[0].load
    const sameKind = p.sets.every((s) => s.load.kind === first.kind && s.load.rm_reps === first.rm_reps)
    const values = p.sets.map((s) => (s.load.value !== undefined ? fmtValue(s.load.value) : '–'))
    if (sameKind && VALUE_LOAD_KINDS.includes(first.kind)) {
      const joined = values.join('/')
      const asOne = fmtLoad({ ...first, value: 0 }, t) ?? ''
      // replace the leading/trailing "0" of the single-value format with the joined values
      parts[0] += ` @ ${asOne.includes('0') ? asOne.replace('0', joined) : `${joined} ${asOne}`}`
    } else parts[0] += ` @ ${loads.map((l) => l ?? '–').join('/')}`
  }
  const rpes = p.sets.map((s) => s.rpe).filter((x): x is number => x !== undefined)
  const rirs = p.sets.map((s) => s.rir).filter((x): x is number => x !== undefined)
  if (rpes.length > 0 && p.sets[0].load.kind !== 'rpe') parts.push(rpes.every((x) => x === rpes[0]) ? `RPE ${fmtValue(rpes[0])}` : `RPE ${rpes.map(fmtValue).join('/')}`)
  if (rirs.length > 0 && p.sets[0].load.kind !== 'rir') parts.push(rirs.every((x) => x === rirs[0]) ? `RIR ${rirs[0]}` : `RIR ${rirs.join('/')}`)
  if (p.tempo) parts.push(t('workouts:summary.tempo', { tempo: p.tempo }))
  // rest 0 is "go straight on" (one bout runs into the next) — say that, not "vila 0 s"
  if (p.rest_s !== undefined) parts.push(p.rest_s === 0 ? t('workouts:summary.noRest') : t('workouts:summary.rest', { n: p.rest_s }))
  return parts.join(' · ')
}
