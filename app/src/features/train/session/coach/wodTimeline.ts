import type { BlockResult, CoachBlock } from '@/hooks/useSessions'

/**
 * The clock around a whole block (for time, AMRAP, EMOM), worked out from the wall clock: a run is
 * only WHEN it started, when it was paused and when each round was tapped, so a locked phone, a
 * reload or a dead battery comes back to the right second. Pure — the hook (useWodClock) keeps the
 * run and plays the sounds.
 */
export interface WodRun {
  /** The block's letter. */
  group: string
  /** When the clock itself starts, ms since epoch — in the future during the count-in. A pause moves it forward. */
  startAt: number
  pausedAt: number | null
  /** Elapsed ms at each round the person tapped as done. */
  marks: number[]
  /** Elapsed ms when it stopped (by hand, by the cap or by itself); null while it runs. */
  endedAt: number | null
}

/** Time to put the phone down and get to the bar. */
export const COUNT_IN_S = 10

export type WodStage = 'lead' | 'work' | 'rest' | 'done'

export interface WodView {
  stage: WodStage
  /** Whole seconds to show: left of the stretch, or passed when `countUp`. */
  seconds: number
  countUp: boolean
  /** 0 → 1 through a counted stretch (for time: towards the cap); 0 when it is open. */
  progress: number
  /** Elapsed ms since the clock started (0 during the count-in). */
  elapsed: number
  /** The round in hand, 1-based (AMRAP: in this window), and the rounds tapped before it. */
  round: number
  roundsDone: number
  rounds: number | null
  window: number
  windows: number
  /** The steps of the stretch — during a rest or the count-in, of the one that comes. */
  steps: number[]
  /** The steps of the work after this one, when they are others (an alternating EMOM). */
  next: number[]
  /** Whole seconds until the clock turns by itself; null when only the person can end it. */
  turnIn: number | null
  /** Names the stretch, so each turn sounds once. */
  turn: string
  /** for_time: the time ran out before the work did. */
  capped: boolean
}

const ceilS = (ms: number) => Math.max(0, Math.ceil(ms / 1000))
const floorS = (ms: number) => Math.max(0, Math.floor(ms / 1000))

export function elapsedOf(run: WodRun, now: number): number {
  return Math.max(0, (run.pausedAt ?? now) - run.startAt)
}

export function wodView(block: CoachBlock, run: WodRun, now: number): WodView {
  const work = block.phases.filter((p) => p.kind === 'work')
  const windows = block.format?.format === 'amrap' ? work.length : 1
  const base = { rounds: block.rounds, windows, window: 1, round: 1, roundsDone: 0, next: [] as number[], capped: false }
  const at = run.pausedAt ?? now
  if (run.endedAt === null && at < run.startAt) {
    const left = run.startAt - at
    return { ...base, stage: 'lead', seconds: ceilS(left), countUp: false, progress: Math.min(1, 1 - left / (COUNT_IN_S * 1000)), elapsed: 0, steps: work[0]?.steps ?? [], turnIn: ceilS(left), turn: 'lead' }
  }
  const elapsed = run.endedAt ?? elapsedOf(run, now)
  return block.format?.format === 'for_time' ? raceView(block, run, elapsed, work.map((p) => p.steps), base) : countedView(block, run, elapsed, base)
}

type Base = Pick<WodView, 'rounds' | 'windows' | 'window' | 'round' | 'roundsDone' | 'next' | 'capped'>

/** For time: the clock counts up, the person says when a round is done, a rest between rounds is counted down. */
function raceView(block: CoachBlock, run: WodRun, elapsed: number, rounds: number[][], base: Base): WodView {
  const cap = block.format?.time_cap_s ? block.format.time_cap_s * 1000 : null
  const rest = (block.format?.rest_s ?? 0) * 1000
  const done = Math.min(run.marks.length, rounds.length)
  const round = Math.min(done + 1, Math.max(1, rounds.length))
  const steps = rounds[round - 1] ?? []
  const shared = { ...base, round, roundsDone: done, steps, elapsed }
  const progress = cap ? Math.min(1, elapsed / cap) : 0
  if (run.endedAt !== null || (cap !== null && elapsed >= cap)) {
    const stop = cap !== null ? Math.min(elapsed, cap) : elapsed
    return { ...shared, stage: 'done', elapsed: stop, seconds: floorS(stop), countUp: true, progress, turnIn: null, turn: 'done', capped: done < rounds.length }
  }
  const restEnds = rest > 0 && done > 0 && done < rounds.length ? run.marks[done - 1] + rest : 0
  if (elapsed < restEnds) {
    const left = restEnds - elapsed
    return { ...shared, stage: 'rest', seconds: ceilS(left), countUp: false, progress: 1 - left / rest, turnIn: ceilS(left), turn: `rest:${done}` }
  }
  return { ...shared, stage: 'work', seconds: floorS(elapsed), countUp: true, progress, turnIn: cap === null ? null : ceilS(cap - elapsed), turn: rest > 0 ? `work:${done}` : 'work' }
}

/** AMRAP and EMOM: every stretch has its length, one hands over to the next by itself. */
function countedView(block: CoachBlock, run: WodRun, elapsed: number, base: Base): WodView {
  const amrap = block.format?.format === 'amrap'
  const lengths = block.phases.map((p) => (p.seconds ?? 0) * 1000)
  const total = lengths.reduce((sum, ms) => sum + ms, 0)
  if (run.endedAt !== null || elapsed >= total) {
    const stop = Math.min(elapsed, total)
    return { ...base, stage: 'done', seconds: floorS(stop), countUp: true, progress: 1, elapsed: stop, window: base.windows, roundsDone: run.marks.length, steps: [], turnIn: null, turn: 'done' }
  }
  let i = 0
  let from = 0
  while (elapsed >= from + lengths[i]) from += lengths[i++]
  const p = block.phases[i]
  const left = from + lengths[i] - elapsed
  const roundsDone = amrap ? run.marks.filter((m) => m >= from).length : p.round - 1
  const after = block.phases.slice(i + 1).find((x) => x.kind === 'work')
  return {
    ...base, stage: p.kind, seconds: ceilS(left), countUp: false, progress: 1 - left / lengths[i], elapsed,
    window: amrap ? p.round : 1, round: amrap ? roundsDone + 1 : p.round, roundsDone,
    steps: p.kind === 'work' ? p.steps : after?.steps ?? [],
    next: p.kind === 'work' && !amrap && after && after.steps.join() !== p.steps.join() ? after.steps : [],
    turnIn: ceilS(left), turn: `${p.kind}:${i}`,
  }
}

/** The rounds tapped in each window of an AMRAP. */
export function roundsPerWindow(block: CoachBlock, marks: readonly number[]): number[] {
  const out: number[] = []
  let from = -1
  for (const p of block.phases) {
    const to = Math.max(0, from) + (p.seconds ?? 0) * 1000
    // the tap that lands with the last beep counts: the round was done in this window
    if (p.kind === 'work') out.push(marks.filter((m) => m > from && m <= to).length)
    from = to
  }
  return out
}

/** Longest score the server takes (server PRESCRIPTION_LIMITS.timeSMax). */
const TIME_MAX_S = 36_000

/** What the clock knows about the score — the result sheet starts from it and the person fills in the rest. */
export function resultOfRun(block: CoachBlock, run: WodRun, now: number): BlockResult {
  const v = wodView(block, { ...run, endedAt: run.endedAt ?? elapsedOf(run, now) }, now)
  const splits = run.marks.map((m, i) => Math.round((m - (run.marks[i - 1] ?? 0)) / 1000))
  const withSplits = splits.length > 1 ? { splits_s: splits } : {}
  if (block.format?.format === 'for_time') {
    const time_s = Math.min(TIME_MAX_S, Math.max(1, v.seconds))
    return v.capped ? { capped: true, time_s, rounds: v.roundsDone, ...withSplits } : { time_s, ...withSplits }
  }
  if (block.format?.format === 'amrap') {
    const per = roundsPerWindow(block, run.marks)
    return per.length > 1 ? { windows: per.map((rounds) => ({ rounds, reps: 0 })) } : { rounds: run.marks.length, ...withSplits }
  }
  // an EMOM ended early: the rounds whose time had passed
  let passed = 0
  let from = 0
  for (const [i, p] of block.phases.entries()) {
    from += (p.seconds ?? 0) * 1000
    const lastOfRound = block.phases.slice(i + 1).every((x) => x.kind === 'rest' || x.round !== p.round)
    if (p.kind === 'work' && lastOfRound && v.elapsed >= from) passed = p.round
  }
  return { rounds: passed }
}
