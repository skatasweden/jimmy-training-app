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
import { pickText, type TextTranslations } from '@/lib/content-name'
import { formatNumber } from '@/lib/number'
import { WORKOUT_LIMITS, levelOfZone, type LoadKind, type Prescription, type SetTarget, type WorkoutRow, type WorkoutRowInput } from '@/hooks/useWorkouts'

export type TargetKind = 'reps' | 'reps_range' | 'time_s' | 'distance_m' | 'calories'
export const TARGET_KINDS: readonly TargetKind[] = ['reps', 'reps_range', 'time_s', 'distance_m', 'calories']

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
  /** `load_text` in other languages (written through the API) — kept as long as the text is. */
  load_text_translations?: TextTranslations
  set_count: number
  uniform: boolean
  /** At least `set_count` long (a lowered count keeps what the later sets held); when `uniform`, index 0 is the template. */
  sets: SetDraft[]
  /** The row's rest: after every set without one of its own. */
  rest_s: string
  /** Each set's own rest, '' = the row's; undefined = no set has one. Not part of `sets`: 3 equal sets may well rest differently. */
  set_rests?: string[]
  /** The rests are edited one per set ("Olika vila per set"), not as one value for all. */
  rests_varied?: boolean
  tempo: string
  notes: string
  /** `notes` in other languages (written through the API) — kept as long as the note is. */
  notes_translations?: TextTranslations
  /** Done once, before the first round or after the last (a block with a format) — written through the API, kept as it is. */
  once?: 'start' | 'end'
  /**
   * Set when the stored prescription cannot be expressed as ONE target kind and ONE load kind
   * (isExpressible): the prescription as the server gave it. While set, the row is read-only in
   * the builder and `prescriptionFromDraft` answers it untouched.
   */
  raw?: Prescription
}

const emptySet = (): SetDraft => ({ value: '', max: '', load: '', rpe: '', rir: '' })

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
  if (s.calories !== undefined) return { kind: 'calories', value: str(s.calories), max: '' }
  return { kind: 'distance_m', value: str(s.distance_m), max: '' }
}

function setDraftOf(s: SetTarget): SetDraft {
  const t = targetOf(s)
  return { value: t.value, max: t.max, load: str(s.load?.value), rpe: str(s.rpe), rir: str(s.rir) }
}

const sameSet = (a: SetDraft, b: SetDraft) => a.value === b.value && a.max === b.max && a.load === b.load && a.rpe === b.rpe && a.rir === b.rir

/**
 * Can the builder's row model hold this prescription without changing it? Every set must share the
 * first set's target kind and load kind — and, where the row has ONE field for it, the same
 * `rm_reps` (percent_rm) and the same text (free). "As many as possible" and a pair ("60/42,5 kg")
 * have no field in the builder.
 */
export function isExpressible(p: Prescription): boolean {
  const first = p.sets[0]
  if (!first) return true
  const kind = targetOf(first).kind
  const load = first.load ?? { kind: 'free' as const }
  if (p.sets.some((s) => s.max || s.women)) return false
  return p.sets.every((s) => {
    const l = s.load ?? { kind: 'free' as const }
    return targetOf(s).kind === kind && l.kind === load.kind && (l.rm_reps ?? 1) === (load.rm_reps ?? 1) && (l.text ?? '') === (load.text ?? '') && JSON.stringify(l.text_translations) === JSON.stringify(load.text_translations)
  })
}

/** What the row's ONE rest field shows: the value all its sets rest, wherever it is written. */
export const sameRest = (d: Pick<RowDraft, 'rest_s' | 'set_rests'>): string => d.set_rests?.[0] || d.rest_s

/** The sets' own rests as the draft keeps them — nothing when no set has one. */
function restsOf(p: Prescription): Pick<RowDraft, 'set_rests' | 'rests_varied'> {
  if (p.sets.every((s) => s.rest_s === undefined)) return {}
  const varied = p.sets.some((s) => (s.rest_s ?? p.rest_s) !== (p.sets[0].rest_s ?? p.rest_s))
  return { set_rests: p.sets.map((s) => str(s.rest_s)), ...(varied ? { rests_varied: true } : {}) }
}

/** Another number of sets: a new one is like the last, and a lowered count forgets nothing (the field is empty for a moment while a number is typed over). */
export function withSetCount(d: RowDraft, n: number): RowDraft {
  const grown = <T>(list: T[], copy: (x: T) => T) => (list.length >= n ? list : [...list, ...Array.from({ length: n - list.length }, () => copy(list[list.length - 1]))])
  return {
    ...d, set_count: n,
    sets: grown(d.sets.length > 0 ? d.sets : [emptySet()], (s) => ({ ...s })),
    ...(d.set_rests?.length ? { set_rests: grown(d.set_rests, (r) => r) } : {}),
  }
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
    ...(first.load?.text_translations ? { load_text_translations: first.load.text_translations } : {}),
    set_count: sets.length,
    uniform,
    sets,
    rest_s: str(p.rest_s),
    ...restsOf(p),
    tempo: p.tempo ?? '',
    notes: p.notes ?? '',
    ...(p.notes_translations ? { notes_translations: p.notes_translations } : {}),
    ...(p.once ? { once: p.once } : {}),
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

/** The server's own limits (server/workout/prescription.ts PRESCRIPTION_LIMITS), so a value it would refuse is said at its field — a refused save would only say that nothing was saved. */
const TARGET_MAX: Record<TargetKind, number> = { reps: WORKOUT_LIMITS.repsMax, reps_range: WORKOUT_LIMITS.repsMax, time_s: WORKOUT_LIMITS.timeSMax, distance_m: WORKOUT_LIMITS.distanceMMax, calories: 9_999 }
const TEMPO_RE = /^[0-9xX-]{1,12}$/

/** Something is written and it is not a number that passes. An empty field is never wrong here. */
const wrong = (s: string, ok: (n: number) => boolean): boolean => {
  if (!s.trim()) return false
  const n = num(s)
  return n === undefined || !ok(n)
}
const within = (min: number, max: number) => (n: number) => n >= min && n <= max
const isRpe = (n: number) => within(1, 10)(n) && Number.isInteger(n * 2)
const isRir = (n: number) => within(0, WORKOUT_LIMITS.rirMax)(n) && Number.isInteger(n)
const isRest = (n: number) => within(0, WORKOUT_LIMITS.restSMax)(Math.round(n))

function loadPasses(kind: LoadKind): (n: number) => boolean {
  switch (kind) {
    case 'kg': return within(0, WORKOUT_LIMITS.kgMax)
    case 'rpe': return isRpe
    case 'rir': return isRir
    case 'watts': return within(1, WORKOUT_LIMITS.wattsMax)
    case 'percent_ftp': return within(1, WORKOUT_LIMITS.percentFtpMax)
    default: return within(0, WORKOUT_LIMITS.percentMax)
  }
}

/** What is wrong with a row: the word for it (workouts:errors.*) and, for a value of one set, which one (0-based; the template when uniform). */
export interface DraftProblem { key: string; set?: number }

/** The first thing the server would refuse in a row, or null. Every used set needs a target value; a range needs max ≥ min. */
export function draftProblem(d: RowDraft): DraftProblem | null {
  const restless = (d.set_rests ?? []).slice(0, d.set_count).findIndex((r) => wrong(r, isRest))
  const rest = restless >= 0 ? { key: 'restInvalid', set: restless } : wrong(d.rest_s, isRest) ? { key: 'restInvalid' } : null
  if (d.raw) return rest // the rest is stored as it is — the server already accepted it
  if (d.set_count < 1) return { key: 'setsRequired' }
  if (d.load_kind === 'percent_rm' && wrong(d.rm_reps, (n) => within(1, WORKOUT_LIMITS.rmRepsMax)(Math.round(n)))) return { key: 'rmInvalid' }
  const sets = d.uniform ? d.sets.slice(0, 1) : effectiveSets(d)
  for (const [set, s] of sets.entries()) {
    const v = int(s.value)
    if (v === undefined || v < 1) return { key: 'targetRequired', set }
    if (v > TARGET_MAX[d.target_kind]) return { key: 'targetTooHigh', set }
    if (d.target_kind === 'reps_range') {
      const m = int(s.max)
      if (m === undefined || m < v) return { key: 'rangeInvalid', set }
      if (m > TARGET_MAX.reps_range) return { key: 'targetTooHigh', set }
    }
    if (VALUE_LOAD_KINDS.includes(d.load_kind) && wrong(s.load, loadPasses(d.load_kind))) return { key: 'loadInvalid', set }
    if (wrong(s.rpe, isRpe)) return { key: 'rpeInvalid', set }
    if (wrong(s.rir, isRir)) return { key: 'rirInvalid', set }
  }
  if (rest) return rest
  return d.tempo.trim() && !TEMPO_RE.test(d.tempo.trim()) ? { key: 'tempoInvalid' } : null
}

/** The word for the first problem of a row (workouts:errors.*), or null. */
export const validateDraft = (d: RowDraft): string | null => draftProblem(d)?.key ?? null

function loadOf(d: RowDraft, s: SetDraft): SetTarget['load'] {
  const load: SetTarget['load'] = { kind: d.load_kind }
  if (d.load_kind === 'zone') load.value = zoneOfDraft(s.load)
  else if (VALUE_LOAD_KINDS.includes(d.load_kind)) {
    const v = num(s.load)
    if (v !== undefined) load.value = v
  }
  if (d.load_kind === 'percent_rm') load.rm_reps = int(d.rm_reps) ?? 1
  if (d.load_kind === 'free' && d.load_text.trim()) {
    load.text = d.load_text.trim()
    if (d.load_text_translations) load.text_translations = d.load_text_translations
  }
  return load
}

/** A row the editor cannot express with the draft's rests; the very same object while they are untouched. */
function rawWithRests(p: Prescription, d: RowDraft): Prescription {
  const row = int(d.rest_s)
  const own = p.sets.map((_, i) => int(d.set_rests?.[i] ?? ''))
  if (row === p.rest_s && p.sets.every((s, i) => s.rest_s === own[i])) return p
  const { rest_s: _row, ...rest } = p
  return {
    ...rest,
    sets: p.sets.map(({ rest_s: _own, ...s }, i) => (own[i] === undefined ? s : { ...s, rest_s: own[i] })),
    ...(row === undefined ? {} : { rest_s: row }),
  }
}

export function prescriptionFromDraft(d: RowDraft): Prescription {
  if (d.raw) return rawWithRests(d.raw, d)
  const sets: SetTarget[] = effectiveSets(d).map((s, i) => {
    const set: SetTarget = { load: loadOf(d, s) }
    const v = int(s.value) ?? 1
    switch (d.target_kind) {
      case 'reps': set.reps = v; break
      case 'reps_range': set.reps_range = { min: v, max: int(s.max) ?? v }; break
      case 'time_s': set.time_s = v; break
      case 'distance_m': set.distance_m = v; break
      case 'calories': set.calories = v; break
    }
    const rpe = num(s.rpe)
    if (rpe !== undefined) set.rpe = rpe
    const rir = int(s.rir)
    if (rir !== undefined) set.rir = rir
    const own = int(d.set_rests?.[i] ?? '')
    if (own !== undefined) set.rest_s = own
    return set
  })
  const p: Prescription = { sets }
  const rest = int(d.rest_s)
  if (rest !== undefined) p.rest_s = rest
  if (d.tempo.trim()) p.tempo = d.tempo.trim()
  if (d.notes.trim()) {
    p.notes = d.notes.trim()
    if (d.notes_translations) p.notes_translations = d.notes_translations
  }
  if (d.once) p.once = d.once
  return p
}

export function rowFromDraft(d: RowDraft): WorkoutRowInput {
  const row: WorkoutRowInput = { exercise_id: d.exercise_id, superset_group: d.superset_group.trim() || null, prescription: prescriptionFromDraft(d) }
  if (d.id) row.id = d.id
  return row
}

/** The block letter as the server keys it: trimmed, upper case; null for a straight row. */
export const blockLetter = (group: string | null | undefined): string | null => (group ?? '').trim().toUpperCase() || null

/** Superset labels per row: rows sharing a letter get "A1", "A2", … in list order. A letter only one row has is no superset → null. */
export function supersetLabels(groups: Array<string | null | undefined>): Array<string | null> {
  const letters = groups.map(blockLetter)
  return letters.map((letter, i) => (letter && letters.filter((l) => l === letter).length > 1 ? `${letter}${letters.slice(0, i + 1).filter((l) => l === letter).length}` : null))
}

type T = (key: string, opts?: Record<string, unknown>) => string

/** Both numbers of a pair ("15/12"), or the one number when there is no pair (or the same number twice). */
const pair = (men: number, women: number | undefined): string => (women === undefined || women === men ? fmtValue(men) : `${fmtValue(men)}/${fmtValue(women)}`)

/** "max reps", "max kalorier", "max meter". */
const fmtMax = (kind: NonNullable<SetTarget['max']>, t: T) => t(`workouts:summary.max.${kind}`)

export function fmtTarget(s: SetTarget, t: T): string {
  const w = s.women
  // "5+": at least this many, then as many as you can
  if (s.reps !== undefined) return `${pair(s.reps, w?.reps)}${s.max === 'reps' ? '+' : ''}`
  if (s.reps_range) return `${s.reps_range.min}–${s.reps_range.max}`
  // whole minutes read as minutes ("5 min"); anything else stays in seconds ("90 s")
  if (s.time_s !== undefined) {
    const minutes = (n: number | undefined) => n === undefined || (n >= 120 && n % 60 === 0)
    const time = minutes(s.time_s) && minutes(w?.time_s)
      ? t('workouts:summary.minutes', { n: pair(s.time_s / 60, w?.time_s === undefined ? undefined : w.time_s / 60) })
      : t('workouts:summary.seconds', { n: pair(s.time_s, w?.time_s) })
    return s.max ? `${time} ${fmtMax(s.max, t)}` : time
  }
  if (s.distance_m !== undefined) return t('workouts:summary.meters', { n: pair(s.distance_m, w?.distance_m) })
  if (s.calories !== undefined) return t('workouts:summary.calories', { n: pair(s.calories, w?.calories) })
  if (s.max) return fmtMax(s.max, t)
  return '?'
}

/** The load of one set, with both numbers of a pair: "60/42,5 kg". */
export function fmtSetLoad(s: SetTarget, t: T): string | null {
  if (s.load?.kind === 'kg' && s.load.value !== undefined && s.women?.kg !== undefined) return `${pair(s.load.value, s.women.kg)} kg`
  return s.load ? fmtLoad(s.load, t) : null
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
    case 'free': return l.text ? pickText(l.text, l.text_translations, i18n.resolvedLanguage ?? i18n.language) : null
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

/** One value per set, or — when they repeat with the sets' own block — one round of them. */
const onePeriod = <X,>(list: readonly X[], size: number | undefined): readonly X[] => (size && list.every((x, i) => x === list[i % size]) ? list.slice(0, size) : list)

/**
 * The rests of a row's sets in words: "vila 90 s", "vila 60/300 s" where they differ, "utan vila"
 * when all go straight on; null when none is prescribed. A last set without a rest is left out.
 */
export function restText(rests: ReadonlyArray<number | null | undefined>, t: T, period?: number): string | null {
  const list = typeof rests[rests.length - 1] === 'number' ? rests : rests.slice(0, -1)
  if (!list.some((r) => typeof r === 'number')) return null
  // rest 0 is "go straight on" (one bout runs into the next) — say that, not "vila 0 s"
  if (list.every((r) => r === 0)) return t('workouts:summary.noRest')
  return t('workouts:summary.rest', { n: list.every((r) => r === list[0]) ? list[0] : onePeriod(list, period).map((r) => r ?? '–').join('/') })
}

/** RPE, RIR and tempo: "RPE 8", "RPE –/–/10" (only the last set), "tempo 3-1-1-0". An effort that is the load itself is said there. */
export function effortParts(p: Prescription, t: T, join: (values: string[]) => string = (v) => v.join('/')): string[] {
  const said = (name: string, kind: LoadKind, values: Array<number | undefined>) => {
    if (values.every((v) => v === undefined) || p.sets[0].load.kind === kind) return []
    const words = values.map((v) => (v === undefined ? '–' : fmtValue(v)))
    return [`${name} ${words.every((w) => w === words[0]) ? words[0] : join(words)}`]
  }
  return [
    ...said('RPE', 'rpe', p.sets.map((s) => s.rpe)),
    ...said('RIR', 'rir', p.sets.map((s) => s.rir)),
    ...(p.tempo ? [t('workouts:summary.tempo', { tempo: p.tempo })] : []),
  ]
}

/** One-line summary: "3 × 8 @ 80 kg · RIR 2 · vila 90 s"; varied sets → "8/8/6 @ 80/80/85 kg"; a repeating block → "6 × (5 min @ Lätt + 30 s @ Hårt) · utan vila". `rests` = the rest that is really played after each set, when the caller knows it (lib/superset.ts playedRests); else the prescribed ones. */
export function summarizePrescription(p: Prescription, t: T, rests: ReadonlyArray<number | null | undefined> = p.sets?.map((s) => s.rest_s ?? p.rest_s) ?? []): string {
  if (!p.sets || p.sets.length === 0) return ''
  const targets = p.sets.map((s) => fmtTarget(s, t))
  const loads = p.sets.map((s) => fmtSetLoad(s, t))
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
    const sameKind = p.sets.every((s) => s.load.kind === first.kind && s.load.rm_reps === first.rm_reps && s.women?.kg === undefined)
    const values = p.sets.map((s) => (s.load.value !== undefined ? fmtValue(s.load.value) : '–'))
    if (sameKind && VALUE_LOAD_KINDS.includes(first.kind)) {
      const joined = values.join('/')
      const asOne = fmtLoad({ ...first, value: 0 }, t) ?? ''
      // replace the leading/trailing "0" of the single-value format with the joined values
      parts[0] += ` @ ${asOne.includes('0') ? asOne.replace('0', joined) : `${joined} ${asOne}`}`
    } else parts[0] += ` @ ${loads.map((l) => l ?? '–').join('/')}`
  }
  const period = repeat?.block.length
  parts.push(...effortParts(p, t, (values) => onePeriod(values, period).join('/')))
  const rest = restText(rests, t, period)
  if (rest) parts.push(rest)
  return parts.join(' · ')
}
