import type { WorkoutBlocks } from '@/hooks/useWorkouts'
import { blockLetter, restText, withSetCount, type RowDraft } from '@/lib/prescription'
import type { Variant } from '@/lib/variant'
import { rowAsk, rowBlocks, type FormatRow } from '@/lib/wod'

/**
 * An ordinary superset: rows that share a letter, without a clock around them, done in rounds.
 *
 *   to read    playedRests and supersetWords — the rounds, the exercises in order, the rest between
 *              them and after each round. The rests follow the rule of the coach script
 *              (server/coach/script.ts); superset.test.ts plays the two against each other.
 *   to build   joinRows, splitRows, moveRow, reorderRows, removeRow on the builder's drafts. A rest
 *              belongs to its PLACE in the superset — between two exercises, or after the round —
 *              so it stays there when the exercises change places. `blocks` are the workout's
 *              formats: a block with a clock has no rests of its own.
 */

type T = (key: string, opts?: Record<string, unknown>) => string

/**
 * The rest after every set of every row (same order as `rows`), as the session plays it: the set's
 * own, else the row's. In a superset nothing between two exercises means straight on (0), and a round
 * that ends before the last exercise (it has fewer sets) still rests as that one does. null =
 * nothing prescribed, or the last set of the workout. [] for a row in a block with a clock.
 */
export function playedRests<R extends FormatRow>(rows: readonly R[], blocks?: WorkoutBlocks): Array<Array<number | null>> {
  const all = new Map<R, Array<number | null>>()
  for (const { format, rows: block } of rowBlocks(rows, blocks, { supersets: true })) {
    const last = block[block.length - 1].prescription
    block.forEach((row, i) => {
      const p = row.prescription
      all.set(row, format ? [] : p.sets.map((s, round) => {
        const own = s.rest_s ?? p.rest_s ?? null
        if (block.slice(i + 1).some((r) => r.prescription.sets.length > round)) return own ?? 0
        return p === last || s.rest_s !== undefined ? own : last.rest_s ?? last.sets.at(-1)?.rest_s ?? own
      }))
    })
  }
  const final = finalRow(rows, blocks)
  const end = final ? all.get(final)! : []
  if (end.length > 0) end[end.length - 1] = null
  return rows.map((r) => all.get(r)!)
}

/** The row whose last set ends the workout: in a superset the last one that is in every round. */
export function finalRow<R extends FormatRow>(rows: readonly R[], blocks?: WorkoutBlocks): R | null {
  const played = rowBlocks(rows, blocks, { supersets: true }).map((b) => b.rows.filter((r) => r.prescription.sets.length > 0)).filter((b) => b.length > 0).at(-1)
  if (!played) return null
  const rounds = Math.max(...played.map((r) => r.prescription.sets.length))
  return played.filter((r) => r.prescription.sets.length === rounds).at(-1)!
}

/** One exercise of a superset: what it asks for in a round (rowAsk), in which rounds when not in all ("varv 1–3"), and what follows before the next one. */
export interface SupersetLine<R> {
  row: R
  target: string
  load: string | null
  effort?: string
  rounds: string | null
  /** "direkt till", "vila 30 s", "vila 0/30 s" (it differs from round to round). null on the last exercise. */
  then: string | null
}

export interface SupersetWords<R> {
  /** "Superset · 3 varv" */
  title: string
  rounds: number
  lines: Array<SupersetLine<R>>
  /** "vila 60 s efter varvet", "vila 60/300 s efter varvet", "utan vila mellan varven"; null when nothing is prescribed. */
  after: string | null
}

/** What comes between two exercises of a superset: one rest, or one per round. */
const betweenText = (rests: ReadonlyArray<number | null>, t: T): string => (rests.every((r) => !r) ? t('workouts:superset.direct') : restText(rests, t)!)

/** What comes after the round: one rest, or one per round. null = nothing prescribed. */
function afterRoundText(rests: ReadonlyArray<number | null>, t: T): string | null {
  const rest = restText(rests, t)
  if (!rest) return null
  return rests.every((r) => !r) ? t('workouts:superset.afterNone') : t('workouts:superset.after', { rest })
}

/**
 * One superset in words — THE wording wherever it is shown (BlockView, the builder, the session
 * card, the preview on Idag). `rows` = the rows of the one superset, in order; `last` = nothing comes
 * after it in the workout, so its last round has no rest.
 */
export function supersetWords<R extends FormatRow>(rows: readonly R[], t: T, { variant = null, last = false }: { variant?: Variant | null; last?: boolean } = {}): SupersetWords<R> {
  const rounds = Math.max(0, ...rows.map((r) => r.prescription.sets.length))
  // a row after it, so that the rest after the last round is there to read
  const rests = playedRests<FormatRow>(last ? rows : [...rows, { superset_group: null, prescription: { sets: [{ load: { kind: 'free' } }] } }])
  const endsRound = (i: number, round: number) => !rows.slice(i + 1).some((r) => r.prescription.sets.length > round)
  const after = Array.from({ length: rounds }, (_, round) => rests[rows.findIndex((r, i) => r.prescription.sets.length > round && endsRound(i, round))][round])
  return {
    title: `${t('workouts:superset.title')} · ${t('workouts:wod.rounds', { count: rounds })}`,
    rounds,
    lines: rows.map((row, i) => {
      const count = row.prescription.sets.length
      return {
        row, ...rowAsk(row.prescription, t, variant),
        rounds: count < rounds ? t('workouts:superset.inRounds', { count }) : null,
        then: i === rows.length - 1 ? null : betweenText(rests[i].filter((_, round) => !endsRound(i, round)), t),
      }
    }),
    after: afterRoundText(after, t),
  }
}

/* ---------- building ---------- */

type Rests = Pick<RowDraft, 'rest_s' | 'set_rests' | 'rests_varied'>
const one = (rest_s: string): Rests => ({ rest_s, set_rests: undefined, rests_varied: undefined })
const restsOf = ({ rest_s, set_rests, rests_varied }: RowDraft): Rests => ({ rest_s, set_rests, rests_varied })
const hasRest = (r: Rests): boolean => [r.rest_s, ...(r.set_rests ?? [])].some((x) => x.trim() !== '')
/** The row with these rests — one per set of ITS sets. */
const give = (d: RowDraft, rests: Rests): RowDraft => withSetCount({ ...d, ...rests }, d.set_count)
const seat = (rows: RowDraft[], rests: Rests[]): RowDraft[] => rows.map((d, i) => give(d, rests[i]))

/** What a new row rests, in seconds. A starting value like the ones below: everything can be changed. */
export const START_REST = '60'
/** Without a rest: for a row whose block has a clock. */
export const withoutRest = (d: RowDraft): RowDraft => give(d, one(''))
/** Rows that had a clock and will be played as sets: straight on between them, and after the last its own rest or `after`. */
export const withStartRests = (rows: RowDraft[], after: string = START_REST): RowDraft[] => rows.map((d, i) => (i < rows.length - 1 ? give(d, one('0')) : hasRest(d) ? d : give(d, one(after))))
/** The row with the rests another one has, or had. */
export const withRestsOf = (d: RowDraft, other: RowDraft): RowDraft => give(d, restsOf(other))

/** Equal sets the builder may give another number, and not a buy-in or a finisher. */
const evenSets = (d: RowDraft): boolean => d.uniform && !d.raw && !d.once
/** A row under a clock is done in the block's rounds. The draft still holds as many sets as it had of its own (withOwnSets). */
export const withRounds = (d: RowDraft, rounds: number): RowDraft => (evenSets(d) ? withSetCount({ ...d, sets: d.sets.slice(0, Math.max(d.set_count, 1)) }, rounds) : d)
/** A row that leaves an AMRAP, where it was one set, has its own number of sets again. */
export const withOwnSets = (d: RowDraft): RowDraft => (evenSets(d) ? withSetCount(d, d.sets.length) : d)

const letterOf = (d: RowDraft | undefined): string | null => blockLetter(d?.superset_group)
/** The rows that share a row's letter, in order; only itself without one. */
const together = (drafts: RowDraft[], d: RowDraft): RowDraft[] => (letterOf(d) ? drafts.filter((x) => letterOf(x) === letterOf(d)) : [d])
/** The list as it is played: each block in one piece, where its first row is. */
const inBlocks = (drafts: RowDraft[]): RowDraft[][] => drafts.filter((d) => together(drafts, d)[0] === d).map((d) => together(drafts, d))
/** The rows in the order they are played. An API writer may have put another exercise between two of a superset. */
export const inPlayOrder = (drafts: RowDraft[]): RowDraft[] => inBlocks(drafts).flat()
const put = (drafts: RowDraft[], changed: RowDraft[]): RowDraft[] => drafts.map((d) => changed.find((c) => c.key === d.key) ?? d)
/** A letter nobody has — nor a clock that is still kept for a letter no row has any more. */
export function freeLetter(drafts: RowDraft[], blocks: WorkoutBlocks): string {
  const taken = new Set([...drafts.map(letterOf), ...Object.keys(blocks)])
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
  return [...letters, ...letters.map((l) => l + l), ...letters.map((l) => l + l + l)].find((l) => !taken.has(l))!
}

/** The row on its way out of its block. */
const leaving = (d: RowDraft, blocks: WorkoutBlocks): RowDraft => (blocks[letterOf(d) ?? '']?.format === 'amrap' ? withOwnSets(d) : d)
/** The row on its way into a block with a clock, whose rows are `block`: it is in every round. */
function entering(d: RowDraft, block: RowDraft[], blocks: WorkoutBlocks): RowDraft {
  const rounds = block.filter((x) => !x.once).map((x) => x.set_count)
  return rounds.length > 0 ? withRounds(leaving(d, blocks), Math.max(...rounds)) : d
}

/** Row `i` and the next one are done together. */
export function joinRows(drafts: RowDraft[], i: number, blocks: WorkoutBlocks = {}): RowDraft[] {
  const [a, b] = [drafts[i], drafts[i + 1]]
  // a letter that only this row has says nothing, unless it has a clock
  const blockOf = (d: RowDraft) => { const l = letterOf(d); return l && (blocks[l] || together(drafts, d).length > 1) ? l : null }
  const [first, second] = [blockOf(a), blockOf(b)]
  if (first && first === second) return drafts
  const letter = first && (blocks[first] || !second || !blocks[second]) ? first : second ?? freeLetter(drafts, blocks)
  const [left, right] = [first ? together(drafts, a) : [a], second ? together(drafts, b) : [b]]
  const all = [...left, ...right]
  let rests: Rests[]
  if (blocks[letter]) rests = all.map((d) => (letterOf(d) === letter ? restsOf(d) : one('')))
  else {
    rests = [...left.slice(0, -1).map(restsOf), one('0'), ...right.map(restsOf)]
    // an exercise added at the end takes over the rest after the round; two that meet rest as the last one does
    const round = restsOf(left[left.length - 1])
    if ((left.length > 1 && right.length === 1) || !hasRest(rests[rests.length - 1])) rests[rests.length - 1] = round
  }
  const clocked = blocks[letter] ? all.filter((d) => letterOf(d) === letter) : null
  return inPlayOrder(put(drafts, seat(all, rests).map((d) => ({ ...(clocked && letterOf(d) !== letter ? entering(d, clocked, blocks) : d), superset_group: letter }))))
}

/**
 * The superset is cut after row `i`: both parts rest as the round did, and one exercise alone is an
 * ordinary one. A clock stays with the part that is done in rounds — when both are, with the larger
 * one, so that a join taken back leaves the block as it was.
 */
export function splitRows(drafts: RowDraft[], i: number, blocks: WorkoutBlocks = {}): RowDraft[] {
  const all = together(drafts, drafts[i])
  const at = all.indexOf(drafts[i]) + 1
  const letter = letterOf(drafts[i])
  if (!letter || at >= all.length) return drafts
  let first = all.slice(0, at)
  const second = all.slice(at)
  const apart = (rows: RowDraft[]) => rows.map((d) => ({ ...d, superset_group: rows.length > 1 ? freeLetter(drafts, blocks) : '' }))
  if (blocks[letter]) {
    const inRounds = (rows: RowDraft[]) => rows.some((d) => !d.once)
    const out = inRounds(first) && (!inRounds(second) || first.length >= second.length) ? second : first
    return put(drafts, apart(withStartRests(out.map((d) => leaving(d, blocks)))))
  }
  first = seat(first, [...first.slice(0, -1).map(restsOf), restsOf(all[all.length - 1])])
  if (first.length === 1) first = [{ ...first[0], superset_group: '' }]
  return put(drafts, [...first, ...apart(second)])
}

/** A row leaves its superset: the others keep the rests of their places, and the one that left rests as the round did. */
function leave(all: RowDraft[], d: RowDraft, blocks: WorkoutBlocks): { stay: RowDraft[]; out: RowDraft } {
  const at = all.indexOf(d)
  const rests = all.map(restsOf)
  const stay = seat(all.filter((x) => x !== d), rests.filter((_, i) => i !== Math.min(at, all.length - 2)))
  const alone = stay.length === 1 && !blocks[letterOf(d) ?? '']
  return {
    stay: alone ? [{ ...stay[0], superset_group: '' }] : stay,
    out: withStartRests([{ ...give(leaving(d, blocks), rests[rests.length - 1]), superset_group: '' }])[0],
  }
}

export function removeRow(drafts: RowDraft[], key: string, blocks: WorkoutBlocks = {}): RowDraft[] {
  const d = drafts.find((x) => x.key === key)!
  const all = together(drafts, d)
  return (all.length > 1 ? put(drafts, leave(all, d, blocks).stay) : drafts).filter((x) => x.key !== key)
}

/** Where one step up or down goes: another place in its own superset, or past the whole block next to it. null = nowhere. */
function step(drafts: RowDraft[], key: string, dir: -1 | 1): RowDraft[][] | null {
  const list = inBlocks(drafts)
  const at = list.findIndex((b) => b.some((d) => d.key === key))
  const block = list[at]
  const i = block.findIndex((d) => d.key === key)
  const swapped = <X,>(xs: X[], a: number, b: number) => xs.map((x, n) => (n === a ? xs[b] : n === b ? xs[a] : x))
  if (block[i + dir]) return list.map((b) => (b === block ? seat(swapped(block, i, i + dir), block.map(restsOf)) : b))
  return list[at + dir] ? swapped(list, at, at + dir) : null
}
export const canMove = (drafts: RowDraft[], key: string, dir: -1 | 1): boolean => step(drafts, key, dir) !== null
export const moveRow = (drafts: RowDraft[], key: string, dir: -1 | 1): RowDraft[] => step(drafts, key, dir)?.flat() ?? drafts

/**
 * The row `key` was dragged to another place (`keys` = the new order). Inside its own superset it
 * only changes place; let go between two exercises of a superset it is part of that one; anywhere
 * else it is on its own.
 */
export function reorderRows(drafts: RowDraft[], keys: string[], key: string, blocks: WorkoutBlocks = {}): RowDraft[] {
  if (keys.every((k, i) => k === drafts[i].key)) return drafts
  const list = keys.map((k) => drafts.find((d) => d.key === k)!)
  const moved = drafts.find((d) => d.key === key)!
  const all = together(drafts, moved)
  const at = list.indexOf(moved)
  let changed: RowDraft[]
  if (all.length > 1 && [list[at - 1], list[at + 1]].some((d) => letterOf(d) === letterOf(moved))) {
    changed = seat(together(list, moved), all.map(restsOf))
  } else {
    const { stay, out } = all.length > 1 ? leave(all, moved, blocks) : { stay: [], out: moved }
    // the superset around the place it was let go
    const around = letterOf(list[at - 1])
    const into = around && around === letterOf(list[at + 1]) ? around : null
    if (into) {
      const inside = blocks[into] ? withoutRest(entering(moved, list.filter((d) => letterOf(d) === into), blocks)) : give(leaving(moved, blocks), one('0'))
      changed = [...stay, { ...inside, superset_group: into }]
    } else changed = [...stay, out]
  }
  return inPlayOrder(put(list, changed))
}
