/**
 * The coach script — THE definition of how a workout is performed, step by step, with its clocks.
 * Pure: given the rows of a workout (or of a session's prescription snapshot) it answers the
 * ordered work steps, the rest that follows each one, the totals and the warnings.
 *
 * The training page plays this script and nothing else: a step with `work_s` runs a countdown, a
 * step with `rest_after_s` starts a rest countdown when it is logged, and "what comes next" is the
 * next step in the list. So whatever an AI (or the builder) writes into the structured fields of
 * a prescription is what every person training gets as clocks — and anything written only as
 * prose in `notes` cannot be timed, which is what `warnings` reports back to the writer.
 *
 * Rules
 *   order      rows by position (a session the person reordered: its `row_order`). Rows sharing a `superset_group` form ONE block placed where its
 *              first row is, performed in rounds: round 1 = set 1 of every row, round 2 = set 2 …
 *              (a row with fewer sets simply drops out of the later rounds).
 *   work       a set with `time_s` is timed work (`work_s`); reps / distance sets are untimed.
 *   rest       after a set = `set.rest_s ?? prescription.rest_s`. Inside a superset round a
 *              missing rest between the exercises means "go straight on" (0); the rest after the
 *              round is the block's LAST row's — also in a round that row has no set in (it has
 *              fewer sets): then its row rest, else its last set's, unless the set that ends the
 *              round has a rest of its own. `null` = nothing prescribed → the player counts up.
 *              The very last step of the workout has no rest.
 *   blocks     every block in the same order, each with its steps. A superset with a FORMAT
 *              (server/workout/blocks.ts: for_time, amrap, emom) also carries `phases` — what its
 *              clock plays — because the clock is around the whole block, not after each set.
 *              Inside it nothing rests by itself, a buy-in (`once: start`) comes before the first
 *              round and a finisher (`once: end`) after the last.
 *   guide      a relative ask (zone, % of FTP, % of max heart rate, % of 1RM, % of the top set)
 *              in the person's own numbers — when `abilities` are given and hold what the ask
 *              needs (guide.ts). Without them the step has no guide and the relative ask stands.
 *   plays      the same thing in words, one line per block (plays.ts).
 */
import type { EffectiveAbilities } from '../ability/metrics.js'
import type { Prescription, SetTarget } from '../workout/prescription.js'
import { blockKey, type WorkoutBlock, type WorkoutBlocks } from '../workout/blocks.js'
import { guidesOfRow, type LoggedSet, type StepGuide } from './guide.js'
import { playsOf, type CoachPlay } from './plays.js'

export type { StepGuide } from './guide.js'

/** What the engine needs of a row — satisfied by WorkoutRowDto and by a session SnapshotRow. */
export interface CoachRow {
  position: number
  exercise_id: string
  exercise: { name: string; load_type: string; movement_pattern?: string } | null
  superset_group: string | null
  prescription: Prescription
}

export interface CoachStep {
  /** 0-based place in the script. */
  index: number
  /** The row (workout_exercises.position) and the set inside it — the address a set is logged at. */
  position: number
  set_number: number
  set_count: number
  /** Superset letter (upper case) and the 1-based round inside it; both null for a straight row. */
  group: string | null
  round: number | null
  exercise: { id: string; name: string }
  /** The prescribed target of this set. */
  set: SetTarget
  /** Seconds of timed work (the set's `time_s`), or null when the set is not timed. */
  work_s: number | null
  /** Seconds of rest after this step: a number (0 = go straight on), or null when nothing is prescribed. */
  rest_after_s: number | null
  /** The set's relative ask in the person's own numbers (kilos, watts, beats/min, pace, RPE) — null when there is nothing to add. */
  guide: StepGuide | null
}

export const COACH_WARNINGS = ['rest_missing', 'timing_in_notes', 'timed_exercise_without_time', 'intensity_missing', 'superset_alone', 'superset_split', 'rest_ignored'] as const
export type CoachWarningCode = (typeof COACH_WARNINGS)[number]

export interface CoachWarning {
  code: CoachWarningCode
  position: number
  exercise: string
  message: string
}

export interface CoachTotals {
  steps: number
  timed_steps: number
  /** Sum of all timed work, seconds. */
  work_s: number
  /** Sum of all prescribed rest, seconds. */
  rest_s: number
  /** Rough length of the whole workout, seconds (see ESTIMATE). */
  estimated_s: number
}

/**
 * One stretch of a formatted block's clock. `seconds` null = open: the person says when it is done
 * (a round for time). A counted phase hands over to the next by itself.
 */
export interface CoachPhase {
  kind: 'work' | 'rest'
  seconds: number | null
  /** 1-based: the round (for_time, emom) or the window (amrap) the phase belongs to. */
  round: number
  /** The steps (their `index`) done in this phase, in order; [] for a rest. */
  steps: number[]
}

export interface CoachBlock {
  /** 0-based place in performing order. */
  index: number
  /** The superset letter; null for a straight row. */
  group: string | null
  /** The rows of the block (their `position`), in order. */
  positions: number[]
  /** The steps of the block (their `index`), in order. */
  steps: number[]
  /** The block's format and settings; null = ordinary sets, played step by step. */
  format: WorkoutBlock | null
  /** Rounds as planned; null when nobody knows beforehand (an open amrap). */
  rounds: number | null
  /** What the clock plays; [] without a format. */
  phases: CoachPhase[]
  /** The clock's whole length in seconds when it is known (amrap, emom; for_time: the cap), else null. */
  clock_s: number | null
}

export interface CoachScript {
  /** The blocks in performing order — every row is in exactly one. */
  blocks: CoachBlock[]
  steps: CoachStep[]
  totals: CoachTotals
  /** In words, how each block will be played — one per block, in performing order. */
  plays: CoachPlay[]
  warnings: CoachWarning[]
}

/** What an untimed set and an unprescribed rest are assumed to take when estimating the length. */
export const ESTIMATE = { untimedSetS: 40, unprescribedRestS: 60 } as const

/** "30 s", "45 sek", "2 min", "90 seconds", "3 minuter" — a duration written as prose. */
const DURATION_IN_TEXT = /\b\d+([.,]\d+)?\s*(s|sek|sec|secs|sekund|sekunder|second|seconds|min|mins|minut|minuter|minute|minutes)\b/i

function setsOf(p: Prescription | null | undefined): SetTarget[] {
  return Array.isArray(p?.sets) ? p.sets : []
}

function restAfter(row: CoachRow, set: SetTarget): number | null {
  const v = set.rest_s ?? row.prescription?.rest_s
  return typeof v === 'number' ? v : null
}

/** The rest after a superset round that ended before the block's last row (it has fewer sets). */
function restAfterRound(row: CoachRow, set: SetTarget, lastRow: CoachRow): number | null {
  if (row === lastRow || typeof set.rest_s === 'number') return restAfter(row, set)
  return lastRow.prescription?.rest_s ?? setsOf(lastRow.prescription).at(-1)?.rest_s ?? restAfter(row, set)
}

function groupKey(row: CoachRow): string | null {
  return blockKey(row.superset_group)
}

/**
 * Rows in performing order, as blocks: a straight row is a block of one, a superset a block of
 * several. `order` (a session's `row_order`, the person's own order) moves whole blocks: a block
 * takes the place of its earliest row in the list; a row the list does not name keeps the plan's
 * place after the named ones.
 */
function blocksOf(rows: CoachRow[], order?: readonly number[] | null): CoachRow[][] {
  const sorted = [...rows].sort((a, b) => a.position - b.position)
  const blocks: CoachRow[][] = []
  const byGroup = new Map<string, CoachRow[]>()
  for (const row of sorted) {
    const key = groupKey(row)
    if (!key) {
      blocks.push([row])
      continue
    }
    const existing = byGroup.get(key)
    if (existing) existing.push(row)
    else {
      const block = [row]
      byGroup.set(key, block)
      blocks.push(block)
    }
  }
  if (!order || order.length === 0) return blocks
  const rank = new Map(order.map((p, i) => [p, i]))
  const rankOf = (b: CoachRow[]) => Math.min(...b.map((r) => rank.get(r.position) ?? order.length + r.position))
  return blocks.map((b, i) => ({ b, i, r: rankOf(b) })).sort((x, y) => x.r - y.r || x.i - y.i).map((x) => x.b)
}

/** The row positions in performing order (blocks kept together) — what a session's `row_order` resolves to. */
export function rowsInOrder(rows: CoachRow[], order?: readonly number[] | null): number[] {
  return blocksOf(rows, order).flat().map((r) => r.position)
}

/**
 * @param abilities   the person's effective abilities (server/ability/read.ts) — a session passes
 *                    the ones frozen in its snapshot. Omitted → no personal numbers.
 * @param logged      per row position, the sets logged so far in a session in progress (guide.ts
 *                    loggedSetsByRow) — a percent_top_set is a share of the row's top set as lifted.
 * @param order       a session's `row_order`: the order the person chose during the session
 *                    (blocks move whole). Omitted → the plan's order.
 * @param formats     the workout's block formats by superset letter (server/workout/blocks.ts).
 */
export function buildCoachScript(rows: CoachRow[], abilities?: EffectiveAbilities | null, logged?: ReadonlyMap<number, readonly LoggedSet[]>, order?: readonly number[] | null, formats: WorkoutBlocks = {}): CoachScript {
  const steps: CoachStep[] = []
  const blocks: CoachBlock[] = []
  const guides = new Map(rows.map((r) => [r.position, guidesOfRow(r, abilities, logged?.get(r.position))]))
  for (const block of blocksOf(rows, order)) {
    const key = groupKey(block[0])
    const format = key ? formats[key] ?? null : null
    if (format) {
      blocks.push(formattedBlock(block, key!, format, steps, blocks.length, guides))
      continue
    }
    const from = steps.length
    const superset = block.length > 1
    const rounds = Math.max(0, ...block.map((r) => setsOf(r.prescription).length))
    for (let round = 1; round <= rounds; round++) {
      const members = block.filter((r) => setsOf(r.prescription).length >= round)
      members.forEach((row, i) => {
        const sets = setsOf(row.prescription)
        const set = sets[round - 1]
        const lastOfRound = i === members.length - 1
        steps.push({
          index: steps.length,
          position: row.position,
          set_number: round,
          set_count: sets.length,
          group: superset ? groupKey(row) : null,
          round: superset ? round : null,
          exercise: { id: row.exercise_id, name: row.exercise?.name ?? '' },
          set,
          work_s: typeof set.time_s === 'number' ? set.time_s : null,
          rest_after_s: superset && !lastOfRound ? restAfter(row, set) ?? 0 : restAfterRound(row, set, block[block.length - 1]),
          guide: guides.get(row.position)?.[round - 1] ?? null,
        })
      })
    }
    blocks.push({ index: blocks.length, group: superset ? key : null, positions: block.map((r) => r.position), steps: steps.slice(from).map((s) => s.index), format: null, rounds: superset ? rounds : null, phases: [], clock_s: null })
  }
  if (steps.length > 0) steps[steps.length - 1].rest_after_s = null

  let workS = 0, restS = 0, estimated = 0, timed = 0
  // a formatted block is timed by its clock; only a race without a cap has to be guessed from its steps
  const byClock = new Set<number>()
  for (const b of blocks) {
    if (!b.format) continue
    for (const i of b.steps) byClock.add(i)
    const rest = b.phases.reduce((sum, p) => sum + (p.kind === 'rest' ? p.seconds ?? 0 : 0), 0)
    const guess = b.steps.reduce((sum, i) => sum + (steps[i].work_s ?? ESTIMATE.untimedSetS), 0) + rest
    const total = b.format.format === 'for_time' ? (b.clock_s === null ? guess : Math.min(b.clock_s, guess)) : b.clock_s ?? 0
    estimated += total
    restS += rest
    if (b.format.format !== 'for_time') workS += total - rest
  }
  steps.forEach((s, i) => {
    if (byClock.has(i)) return
    const last = i === steps.length - 1
    if (s.work_s !== null) { workS += s.work_s; estimated += s.work_s; timed++ } else estimated += ESTIMATE.untimedSetS
    if (s.rest_after_s !== null) { restS += s.rest_after_s; estimated += s.rest_after_s } else if (!last) estimated += ESTIMATE.unprescribedRestS
  })

  return {
    blocks,
    steps,
    totals: { steps: steps.length, timed_steps: timed, work_s: workS, rest_s: restS, estimated_s: estimated },
    plays: playsOf(blocks, steps, new Map(rows.flatMap((r) => (r.prescription?.once ? [[r.position, r.prescription.once] as const] : [])))),
    warnings: warningsOf(rows, steps, blocks),
  }
}

/**
 * A block with a format: its steps (appended to `steps`) and the phases its clock plays. The steps
 * are the plan — an amrap's are the one round (or ladder) that is repeated until time runs out;
 * the rounds actually done are the block's result (server/session/block-result.ts).
 */
function formattedBlock(block: CoachRow[], group: string, format: WorkoutBlock, steps: CoachStep[], index: number, guides: ReadonlyMap<number, Array<StepGuide | null>>): CoachBlock {
  const start = block.filter((r) => r.prescription?.once === 'start')
  const end = block.filter((r) => r.prescription?.once === 'end')
  const body = block.filter((r) => !r.prescription?.once)
  const rounds = Math.max(0, ...body.map((r) => setsOf(r.prescription).length))
  const add = (row: CoachRow, setNumber: number, round: number): number => {
    const sets = setsOf(row.prescription)
    const set = sets[setNumber - 1]
    steps.push({
      index: steps.length, position: row.position, set_number: setNumber, set_count: sets.length, group, round,
      exercise: { id: row.exercise_id, name: row.exercise?.name ?? '' }, set,
      work_s: typeof set.time_s === 'number' ? set.time_s : null, rest_after_s: 0,
      guide: guides.get(row.position)?.[setNumber - 1] ?? null,
    })
    return steps.length - 1
  }
  const all = (row: CoachRow, round: number) => setsOf(row.prescription).map((_, i) => add(row, i + 1, round))

  const before = start.flatMap((r) => all(r, 1))
  const perRound = Array.from({ length: rounds }, (_, i) => {
    const members = body.filter((r) => setsOf(r.prescription).length > i)
    return { members, steps: members.map((r) => add(r, i + 1, i + 1)) }
  })
  const after = end.flatMap((r) => all(r, Math.max(1, rounds)))
  const mine = [...before, ...perRound.flatMap((r) => r.steps), ...after]
  const rest = format.rest_s ?? 0

  const phases: CoachPhase[] = []
  if (format.format === 'amrap') {
    for (let w = 1; w <= (format.windows ?? 1); w++) {
      if (w > 1 && rest > 0) phases.push({ kind: 'rest', seconds: rest, round: w, steps: [] })
      phases.push({ kind: 'work', seconds: format.duration_s ?? 0, round: w, steps: mine })
    }
  } else {
    perRound.forEach((r, i) => {
      const round = i + 1
      if (i > 0 && rest > 0) phases.push({ kind: 'rest', seconds: rest, round, steps: [] })
      if (format.format === 'emom') {
        const every = format.every_s ?? 60
        if (format.alternate) for (const s of r.steps) phases.push({ kind: 'work', seconds: every, round, steps: [s] })
        else phases.push({ kind: 'work', seconds: every, round, steps: r.steps })
      } else {
        phases.push({ kind: 'work', seconds: null, round, steps: [...(i === 0 ? before : []), ...r.steps, ...(i === perRound.length - 1 ? after : [])] })
      }
    })
  }
  const counted = phases.reduce((sum, p) => sum + (p.seconds ?? 0), 0)
  return {
    index, group, positions: block.map((r) => r.position), steps: mine, format,
    // an amrap with a finisher has a fixed number of rounds before it; otherwise nobody knows
    rounds: format.format === 'amrap' && end.length === 0 ? null : rounds,
    phases,
    clock_s: format.format === 'for_time' ? format.time_cap_s ?? null : counted,
  }
}

const LIST = new Intl.ListFormat('en-GB', { type: 'conjunction', style: 'long' })

/** A block with a format has its own clock, which says when to rest and how hard to go on: of its rows only the letter and a rest nobody will see are worth a warning. */
function warningsOf(rows: CoachRow[], steps: CoachStep[], blocks: readonly CoachBlock[]): CoachWarning[] {
  const out: CoachWarning[] = []
  const lastIndex = steps.length - 1
  const sorted = [...rows].sort((a, b) => a.position - b.position)
  const blockOf = new Map(blocks.flatMap((b) => b.positions.map((p) => [p, b] as const)))
  /** Letters already reported as split: once per block, on its first row after a gap. */
  const split = new Set<string>()
  /** Letters whose ignored rest is reported: once per block, on its first row that has one. */
  const ignored = new Set<string>()
  for (const [at, row] of sorted.entries()) {
    const name = row.exercise?.name ?? ''
    const sets = setsOf(row.prescription)
    const mine = steps.filter((s) => s.position === row.position)
    const add = (code: CoachWarningCode, message: string) => out.push({ code, position: row.position, exercise: name, message })
    const letter = groupKey(row)
    const block = blockOf.get(row.position)
    const together = block?.positions ?? []

    if (letter && !block?.format && together.length === 1) {
      add('superset_alone', `Only this row has the letter ${letter}, so it is played alone. The rows of a superset share exactly the same letter, e.g. both A.`)
    }
    if (letter && together[0] !== row.position && groupKey(sorted[at - 1]) !== letter && !split.has(letter)) {
      split.add(letter)
      add('superset_split', `Rows ${LIST.format(together.map(String))} share the letter ${letter} and are played as one block, where row ${together[0]} is; the rows between them are not played in the order you see. Give the second superset its own letter, or put the rows next to each other.`)
    }
    if (block?.format) {
      const rested = typeof row.prescription?.rest_s === 'number' && row.prescription.rest_s > 0 || sets.some((s) => typeof s.rest_s === 'number' && s.rest_s > 0)
      if (letter && rested && !block.format.rest_s && !ignored.has(letter)) {
        ignored.add(letter)
        add('rest_ignored', `This block runs as ${block.format.format} on one clock, so rest_s on its rows is not used. Leave it out. If you want a rest between rounds or windows, put rest_s on the block; for an ordinary superset send blocks { "${letter}": null }.`)
      }
      continue
    }

    // Inside a superset only the last row is asked: its rest is the one after the round, on another row it would split the round.
    if ((together.length < 2 || together.at(-1) === row.position) && mine.some((s) => s.index !== lastIndex && s.rest_after_s === null)) {
      add('rest_missing', 'No rest is prescribed after this exercise, so the coach cannot count the rest down (it counts up instead). Set prescription.rest_s (seconds), or rest_s on a set; use 0 for "go straight on".')
    }
    const timedSets = sets.some((s) => typeof s.time_s === 'number')
    // a run or a row can be asked for in metres or calories instead: the person says when it is done
    const measured = sets.some((s) => typeof s.distance_m === 'number' || typeof s.calories === 'number' || !!s.max)
    if (row.exercise?.load_type === 'time' && sets.length > 0 && !timedSets && !measured) {
      add('timed_exercise_without_time', 'This exercise is measured in time but its sets have no time_s, so the coach cannot run a clock for it. Give each set time_s (seconds) instead of reps.')
    }
    const notes = row.prescription?.notes ?? ''
    const anyRest = typeof row.prescription?.rest_s === 'number' || sets.some((s) => typeof s.rest_s === 'number')
    if (DURATION_IN_TEXT.test(notes) && !timedSets && !anyRest) {
      add('timing_in_notes', 'The notes mention a duration but the row has no time_s and no rest_s. Text is never timed: put work time in sets[].time_s and rest in rest_s, and keep notes for cues.')
    }
    // "How hard" can be said by the load, or by the set's own rpe / rir beside a free load.
    const noIntensity = (s: SetTarget) => typeof s.rpe !== 'number' && typeof s.rir !== 'number' && (!s.load || s.load.kind === 'bodyweight' || (s.load.kind === 'free' && !s.load.text))
    if (row.exercise?.movement_pattern === 'locomotion' && sets.some((s) => typeof s.time_s === 'number' && noIntensity(s))) {
      add('intensity_missing', "This is timed running / cycling / rowing with no intensity, so the person does not know how hard to go. Say how hard on each set: load { kind: 'zone', level: 'easy' | 'moderate' | 'hard' } (or 'very_easy' / 'max', or percent_ftp, percent_max_hr, watts) — the app then shows it in the person's own heart rate, watts and pace. A set-level rpe also counts as saying how hard.")
    }
  }
  return out
}
