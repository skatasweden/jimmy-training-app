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
 *              round is the LAST exercise's. `null` = nothing prescribed → the player counts up.
 *              The very last step of the workout has no rest.
 *   guide      a relative ask (zone, % of FTP, % of max heart rate, % of 1RM, % of the top set)
 *              in the person's own numbers — when `abilities` are given and hold what the ask
 *              needs (guide.ts). Without them the step has no guide and the relative ask stands.
 */
import type { EffectiveAbilities } from '../ability/metrics.js'
import type { Prescription, SetTarget } from '../workout/prescription.js'
import { guidesOfRow, type LoggedSet, type StepGuide } from './guide.js'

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

export const COACH_WARNINGS = ['rest_missing', 'timing_in_notes', 'timed_exercise_without_time', 'intensity_missing'] as const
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

export interface CoachScript {
  steps: CoachStep[]
  totals: CoachTotals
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

function groupKey(row: CoachRow): string | null {
  const k = (row.superset_group ?? '').trim().toUpperCase()
  return k ? k : null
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
 */
export function buildCoachScript(rows: CoachRow[], abilities?: EffectiveAbilities | null, logged?: ReadonlyMap<number, readonly LoggedSet[]>, order?: readonly number[] | null): CoachScript {
  const steps: CoachStep[] = []
  const guides = new Map(rows.map((r) => [r.position, guidesOfRow(r, abilities, logged?.get(r.position))]))
  for (const block of blocksOf(rows, order)) {
    const superset = block.length > 1
    const rounds = Math.max(0, ...block.map((r) => setsOf(r.prescription).length))
    for (let round = 1; round <= rounds; round++) {
      const members = block.filter((r) => setsOf(r.prescription).length >= round)
      members.forEach((row, i) => {
        const sets = setsOf(row.prescription)
        const set = sets[round - 1]
        const prescribed = restAfter(row, set)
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
          rest_after_s: superset && !lastOfRound ? prescribed ?? 0 : prescribed,
          guide: guides.get(row.position)?.[round - 1] ?? null,
        })
      })
    }
  }
  if (steps.length > 0) steps[steps.length - 1].rest_after_s = null

  let workS = 0, restS = 0, estimated = 0, timed = 0
  steps.forEach((s, i) => {
    const last = i === steps.length - 1
    if (s.work_s !== null) { workS += s.work_s; estimated += s.work_s; timed++ } else estimated += ESTIMATE.untimedSetS
    if (s.rest_after_s !== null) { restS += s.rest_after_s; estimated += s.rest_after_s } else if (!last) estimated += ESTIMATE.unprescribedRestS
  })

  return {
    steps,
    totals: { steps: steps.length, timed_steps: timed, work_s: workS, rest_s: restS, estimated_s: estimated },
    warnings: warningsOf(rows, steps),
  }
}

function warningsOf(rows: CoachRow[], steps: CoachStep[]): CoachWarning[] {
  const out: CoachWarning[] = []
  const lastIndex = steps.length - 1
  for (const row of [...rows].sort((a, b) => a.position - b.position)) {
    const name = row.exercise?.name ?? ''
    const sets = setsOf(row.prescription)
    const mine = steps.filter((s) => s.position === row.position)
    const add = (code: CoachWarningCode, message: string) => out.push({ code, position: row.position, exercise: name, message })

    if (mine.some((s) => s.index !== lastIndex && s.rest_after_s === null)) {
      add('rest_missing', 'No rest is prescribed after this exercise, so the coach cannot count the rest down (it counts up instead). Set prescription.rest_s (seconds), or rest_s on a set; use 0 for "go straight on".')
    }
    const timedSets = sets.some((s) => typeof s.time_s === 'number')
    if (row.exercise?.load_type === 'time' && sets.length > 0 && !timedSets) {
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
