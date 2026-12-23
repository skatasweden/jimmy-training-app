/**
 * Block formats — how a superset block runs when it is more than sets and rest (spec
 * docs/superpowers/specs/2026-12-23-wod-formats-design.md). Stored as `workouts.blocks`, keyed by
 * the block's superset letter; the DB only checks "is an object", every rule lives here.
 *
 *   for_time  do all the work as fast as you can. The rounds and rep schemes are the rows' sets
 *             (5 rounds = five sets on each row, 21-15-9 = three). `time_cap_s` stops the clock;
 *             `rest_s` is the rest between rounds.
 *   amrap     as many rounds and reps as possible in `duration_s`. The rows' sets are one round
 *             (or the first rounds of a ladder — past the last one the list starts over).
 *             `windows` repeats it, with `rest_s` between.
 *   emom      a new start every `every_s` (60 = every minute); what is left of it is rest. Every
 *             row in every interval, or — `alternate` — one row per interval. `rest_s` is a rest
 *             after each round.
 *
 * A letter without a block is an ordinary superset. normalizeBlocks() is the ONE validator.
 */
import { normalizeTextTranslations, type TextTranslations } from '../lib/translations.js'
import type { Prescription } from './prescription.js'

export const BLOCK_FORMATS = ['for_time', 'amrap', 'emom'] as const
export type BlockFormat = (typeof BLOCK_FORMATS)[number]

export const VERSION_LEVELS = ['elite', 'rx', 'scaled', 'beginner'] as const
export type VersionLevel = (typeof VERSION_LEVELS)[number]

export const BLOCK_LIMITS = {
  /** Longest clock: a time cap, a window or an interval (3 h covers every real one). */
  clockSMax: 10_800,
  clockSMin: 5,
  windowsMax: 20,
  restSMax: 1_800,
  goalMax: 120,
  versionTextMax: 600,
} as const

export interface BlockVersion {
  level: VersionLevel
  /** What to change, in words ("40/30 kg, ring rows instead of pull-ups"). */
  text: string
  /** The same words in other languages. */
  text_translations?: TextTranslations
}

export interface WorkoutBlock {
  format: BlockFormat
  time_cap_s?: number
  duration_s?: number
  windows?: number
  every_s?: number
  alternate?: boolean
  rest_s?: number
  /** Intended effort, percent. Shown, never calculated on. */
  effort_percent?: number
  /** What to aim for ("Under 10 min"). */
  goal?: string
  goal_translations?: TextTranslations
  versions?: BlockVersion[]
}

export type WorkoutBlocks = Record<string, WorkoutBlock>

export type BlocksResult = { ok: true; value: WorkoutBlocks } | { ok: false; error: 'invalid_blocks'; message: string }

/** What the validator needs of the rows the blocks belong to. */
export interface BlockRow {
  superset_group: string | null
  prescription: Prescription
}

const FIELDS_OF: Record<BlockFormat, readonly string[]> = {
  for_time: ['time_cap_s', 'rest_s'],
  amrap: ['duration_s', 'windows', 'rest_s'],
  emom: ['every_s', 'alternate', 'rest_s'],
}
const CLOCK_FIELDS = ['time_cap_s', 'duration_s', 'windows', 'every_s', 'alternate', 'rest_s'] as const

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function present(v: unknown): boolean {
  return v !== undefined && v !== null
}

function intIn(v: unknown, min: number, max: number): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null
}

function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t.length <= max ? t : null
}

const translationsAre = (max: number) => `{ "en": "…", "fi": "…" } — languages other than Swedish, each at most ${max} characters.`

/** The key a row's superset letter makes: trimmed, upper case; null for a straight row. */
export function blockKey(group: string | null | undefined): string | null {
  const k = (group ?? '').trim().toUpperCase()
  return k ? k : null
}

/**
 * `{ "<letter>": block }` against the rows it is written with. A letter no row carries is refused
 * (the clock would belong to nothing), and so is a setting of another format — a silent drop
 * would hide a misunderstanding from the writer.
 */
export function normalizeBlocks(v: unknown, rows: readonly BlockRow[]): BlocksResult {
  const bad = (message: string): BlocksResult => ({ ok: false, error: 'invalid_blocks', message })
  if (v === undefined || v === null) return { ok: true, value: {} }
  if (!isObj(v)) return bad('blocks is an object keyed by superset letter: { "A": { "format": "amrap", "duration_s": 720 } }.')
  const out: WorkoutBlocks = {}
  for (const [rawKey, raw] of Object.entries(v)) {
    const key = blockKey(rawKey)
    const mine = rows.filter((r) => blockKey(r.superset_group) === key)
    if (!key || mine.length === 0) return bad(`blocks.${rawKey}: no row has superset_group "${rawKey}". Give the rows of the block that letter (one row is enough).`)
    if (out[key]) return bad(`blocks.${rawKey}: the letter is given twice.`)
    if (raw === null) continue // { "A": null } = back to an ordinary superset
    if (!isObj(raw)) return bad(`blocks.${key} is an object with a format.`)
    const format = raw.format as BlockFormat
    if (typeof raw.format !== 'string' || !(BLOCK_FORMATS as readonly string[]).includes(raw.format)) return bad(`blocks.${key}.format is one of ${BLOCK_FORMATS.join(', ')}.`)
    for (const f of CLOCK_FIELDS) {
      if (present(raw[f]) && !FIELDS_OF[format].includes(f)) return bad(`blocks.${key}.${f} does not belong to ${format} (it takes ${FIELDS_OF[format].join(', ')}).`)
    }
    const block: WorkoutBlock = { format }

    const clock = format === 'for_time' ? 'time_cap_s' : format === 'amrap' ? 'duration_s' : 'every_s'
    if (present(raw[clock])) {
      const n = intIn(raw[clock], BLOCK_LIMITS.clockSMin, BLOCK_LIMITS.clockSMax)
      if (n === null) return bad(`blocks.${key}.${clock} is whole seconds, ${BLOCK_LIMITS.clockSMin}–${BLOCK_LIMITS.clockSMax}.`)
      block[clock] = n
    } else if (format !== 'for_time') {
      return bad(`blocks.${key}.${clock} is required for ${format} (whole seconds${format === 'emom' ? '; 60 = every minute' : ''}).`)
    }
    if (present(raw.windows)) {
      const n = intIn(raw.windows, 1, BLOCK_LIMITS.windowsMax)
      if (n === null) return bad(`blocks.${key}.windows is 1–${BLOCK_LIMITS.windowsMax}.`)
      if (n > 1) block.windows = n
    }
    if (present(raw.alternate)) {
      if (typeof raw.alternate !== 'boolean') return bad(`blocks.${key}.alternate is true or false.`)
      if (raw.alternate) block.alternate = true
    }
    if (present(raw.rest_s)) {
      const n = intIn(raw.rest_s, 0, BLOCK_LIMITS.restSMax)
      if (n === null) return bad(`blocks.${key}.rest_s is whole seconds, 0–${BLOCK_LIMITS.restSMax}.`)
      if (n > 0) block.rest_s = n
    }
    if (present(raw.effort_percent)) {
      const n = intIn(raw.effort_percent, 1, 100)
      if (n === null) return bad(`blocks.${key}.effort_percent is 1–100.`)
      block.effort_percent = n
    }
    if (present(raw.goal)) {
      const t = text(raw.goal, BLOCK_LIMITS.goalMax)
      if (t === null) return bad(`blocks.${key}.goal is a text of at most ${BLOCK_LIMITS.goalMax} characters.`)
      if (t) block.goal = t
    }
    if (present(raw.goal_translations)) {
      const tr = normalizeTextTranslations(raw.goal_translations, BLOCK_LIMITS.goalMax)
      if (!tr.ok) return bad(`blocks.${key}.goal_translations is ${translationsAre(BLOCK_LIMITS.goalMax)}`)
      if (tr.value && !block.goal) return bad(`blocks.${key}.goal_translations needs a goal: that field is the original (Swedish).`)
      if (tr.value) block.goal_translations = tr.value
    }
    if (present(raw.versions)) {
      if (!Array.isArray(raw.versions)) return bad(`blocks.${key}.versions is a list of { level, text }.`)
      const versions: BlockVersion[] = []
      for (const item of raw.versions) {
        const level = isObj(item) ? item.level : null
        const t = isObj(item) ? text(item.text, BLOCK_LIMITS.versionTextMax) : null
        if (typeof level !== 'string' || !(VERSION_LEVELS as readonly string[]).includes(level) || !t) {
          return bad(`blocks.${key}.versions: each is { "level": ${VERSION_LEVELS.join(' | ')}, "text": what to change (at most ${BLOCK_LIMITS.versionTextMax} characters) }.`)
        }
        if (versions.some((x) => x.level === level)) return bad(`blocks.${key}.versions has "${level}" twice.`)
        const tr = normalizeTextTranslations((item as Record<string, unknown>).text_translations, BLOCK_LIMITS.versionTextMax)
        if (!tr.ok) return bad(`blocks.${key}.versions: text_translations is ${translationsAre(BLOCK_LIMITS.versionTextMax)}`)
        versions.push({ level: level as VersionLevel, text: t, ...(tr.value ? { text_translations: tr.value } : {}) })
      }
      if (versions.length > 0) block.versions = versions.sort((a, b) => VERSION_LEVELS.indexOf(a.level) - VERSION_LEVELS.indexOf(b.level))
    }
    if (format === 'emom' && mine.some((r) => r.prescription.once)) return bad(`blocks.${key}: an emom has no buy-in or finisher (prescription.once) — put that row in a block of its own.`)
    if (mine.every((r) => r.prescription.once)) return bad(`blocks.${key}: every row is done once (prescription.once), so there is nothing to repeat — leave "once" out.`)
    out[key] = block
  }
  return { ok: true, value: out }
}

/** Defensive reader for stored blocks (jsonb): a malformed entry is dropped, never thrown on. */
export function readBlocks(raw: unknown): WorkoutBlocks {
  if (!isObj(raw)) return {}
  const out: WorkoutBlocks = {}
  for (const [k, v] of Object.entries(raw)) {
    if (!isObj(v) || !(BLOCK_FORMATS as readonly string[]).includes(v.format as string)) continue
    if (v.format === 'amrap' && typeof v.duration_s !== 'number') continue
    if (v.format === 'emom' && typeof v.every_s !== 'number') continue
    out[k] = v as unknown as WorkoutBlock
  }
  return out
}

/** The blocks whose letter is still on a row — what stays when the rows are replaced without sending blocks. */
export function keepLiveBlocks(blocks: WorkoutBlocks, rows: ReadonlyArray<{ superset_group: string | null }>): WorkoutBlocks {
  const live = new Set(rows.map((r) => blockKey(r.superset_group)))
  return Object.fromEntries(Object.entries(blocks).filter(([k]) => live.has(k)))
}
