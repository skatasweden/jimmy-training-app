import type { CoachStep, SetLog, SnapshotRow } from '@/hooks/useSessions'
import { setKey } from '@/lib/coach'
import { blockLetter } from '@/lib/wod'

/**
 * Where a session goes from a set — pure functions over the coach script's steps, so the clock, the
 * card in hand and the buttons all give the same answer. The order, the rounds and the rests are the
 * script's (server/coach/script.ts); nothing here decides one.
 */

/** The set's address, "position:set": what the clock, the logs and the page know it by (its place in the list changes when the person reorders). */
export const keyOf = (st: Pick<CoachStep, 'position' | 'set_number'>) => setKey(st.position, st.set_number)

/** Two sets of the same exercise, or of the same superset. */
export const sameBlock = (a: CoachStep, b: CoachStep) => a.position === b.position || (a.group !== null && a.group === b.group)

/**
 * Seconds of rest after a set (null = none prescribed). The script gives the very last step none; when
 * something follows it after all, it rests as it is written — in a superset as the round does, which is
 * its last row's rest also when that row has no set left (script.ts restAfterRound).
 */
export function restAfter(st: CoachStep, rows: readonly SnapshotRow[]): number | null {
  const own = rows.find((r) => r.position === st.position)?.prescription
  const last = st.group === null ? own : rows.filter((r) => blockLetter(r.superset_group) === st.group).sort((a, b) => a.position - b.position).at(-1)?.prescription
  return st.rest_after_s ?? st.set.rest_s ?? last?.rest_s ?? (last === own ? undefined : last?.sets.at(-1)?.rest_s) ?? own?.rest_s ?? null
}

/**
 * The script with the sets the person added themselves: after the planned ones of their block. The
 * first one added to each exercise of a superset makes one more round, the second ones the round
 * after it. An added set asks for the same as its row's last planned one and rests like it.
 */
export function withAdded(steps: CoachStep[], added: ReadonlyArray<{ position: number; set_number: number }>, rows: readonly SnapshotRow[]): CoachStep[] {
  if (added.length === 0) return steps
  return steps.flatMap((end, i) => {
    const next = steps[i + 1]
    if (next && sameBlock(end, next)) return [end]
    const block = steps.filter((st) => sameBlock(st, end))
    /** Straight on to the next exercise, or the rest the plan has between the two. */
    const between = (position: number) => block.filter((st, n) => st.position === position && block[n + 1]?.round === st.round).at(-1)?.rest_after_s ?? 0
    const mine = added.filter((a) => block.some((st) => st.position === a.position))
      .map((a) => ({ ...a, nth: added.filter((x) => x.position === a.position && x.set_number <= a.set_number).length }))
      .sort((a, b) => a.nth - b.nth)
    return [end, ...mine.map((a, n): CoachStep => {
      const like = block.filter((st) => st.position === a.position).at(-1)!
      return {
        ...like, set_number: a.set_number, set_count: Math.max(...mine.filter((m) => m.position === a.position).map((m) => m.set_number)),
        round: like.round === null ? null : roundsOf(steps, end) + a.nth, guide: null,
        rest_after_s: mine[n + 1]?.nth === a.nth ? between(a.position) : restAfter(end, rows),
      }
    })]
  })
}

/** How many rounds the superset of a set has (0 for a straight exercise). */
export const roundsOf = (steps: readonly CoachStep[], st: CoachStep): number => Math.max(...steps.filter((x) => sameBlock(x, st)).map((x) => x.round ?? 0))

/** The sets of one round of a superset, in order. */
const roundOf = (steps: readonly CoachStep[], st: CoachStep) => steps.filter((x) => st.round !== null && sameBlock(x, st) && x.round === st.round)

/**
 * The sets in hand together with `st`: what one tap on "Klar" ticks. In a superset every open set of
 * the round up to the next rest, so front squats straight on to back squats are one. A set with a
 * clock of its own is always alone, and so is a set outside a superset, or one already answered.
 */
export function goInHand(steps: readonly CoachStep[], st: CoachStep, isOpen: (st: CoachStep) => boolean): CoachStep[] {
  const goes: CoachStep[][] = [[]]
  for (const x of isOpen(st) ? roundOf(steps, st) : []) {
    const alone = isOpen(x) && x.work_s !== null
    if (alone) goes.push([])
    if (isOpen(x)) goes.at(-1)!.push(x)
    if (alone || x.rest_after_s) goes.push([])
  }
  return goes.find((go) => go.includes(st)) ?? [st]
}

/**
 * Seconds of rest before what comes after `done` (null = none prescribed). The sets of its round that
 * follow it and are already answered (skipped, or done before) are passed, with their rest: a round
 * whose last exercise was skipped still rests as the round does.
 */
export function restBeforeNext(steps: readonly CoachStep[], done: CoachStep, isOpen: (st: CoachStep) => boolean, rows: readonly SnapshotRow[]): number | null {
  let rest = restAfter(done, rows)
  const round = roundOf(steps, done)
  for (const st of round.slice(round.indexOf(done) + 1)) {
    if (isOpen(st)) break
    const after = restAfter(st, rows)
    if (after === null ? !rest : after > (rest ?? 0)) rest = after
  }
  return rest
}

/** A set was skipped and nothing is left of its round: the last set that was done in it, which the rest of the round comes after. null = the round goes on, or nothing in it was done. */
export function roundEndedBy(steps: readonly CoachStep[], skipped: CoachStep, isOpen: (st: CoachStep) => boolean, isDone: (st: CoachStep) => boolean): CoachStep | null {
  const round = roundOf(steps, skipped)
  return round.some(isOpen) ? null : round.filter(isDone).at(-1) ?? null
}

/** What comes after `done`: what is left of its own exercise or superset, else the first open set after it, else the first open one at all. */
export function nextOpen(steps: CoachStep[], done: CoachStep | null, isOpen: (st: CoachStep) => boolean): CoachStep | null {
  const at = done ? steps.findIndex((st) => keyOf(st) === keyOf(done)) : -1
  const open = steps.filter(isOpen)
  return (done && open.find((st) => sameBlock(st, done))) || (open.find((st) => steps.indexOf(st) > at) ?? open[0] ?? null)
}

/** The sets done in one go that ends with `done`: back to the last rest inside its exercise or superset. */
export function goEndingWith(steps: CoachStep[], done: CoachStep): CoachStep[] {
  const at = steps.findIndex((st) => keyOf(st) === keyOf(done))
  let from = at
  while (from > 0 && sameBlock(steps[from - 1], done) && steps[from - 1].rest_after_s === 0) from--
  return steps.slice(from, at + 1)
}

/** "As many as possible" was done and nobody has said how many. */
export function lacksCount(st: CoachStep, values: Partial<Pick<SetLog, 'reps' | 'calories' | 'distance_m'>> | undefined): boolean {
  return !!st.set.max && !!values && (values[st.set.max] ?? null) === null
}
