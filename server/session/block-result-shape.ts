/**
 * What a block's result looks like (workout_sessions.block_results, by the block's letter) and its
 * defensive reader. Apart from the engine (block-result.ts) because the session DTO needs only this.
 */
import type { VersionLevel } from '../workout/blocks.js'
import type { Variant } from './derive.js'

/** A value for every set of a row, or one per set in the order they were done (null = as prescribed). */
export type PerSet = number | Array<number | null>

export interface BlockResult {
  /** for_time: start to finish (the cap, when it was hit). */
  time_s?: number
  /** Full rounds done (amrap: all windows together). */
  rounds?: number
  /** Reps into the round that was not finished. */
  reps?: number
  /** amrap with windows: each window's own score. */
  windows?: Array<{ rounds: number; reps: number }>
  /** for_time: the cap was hit before the work was done. */
  capped?: boolean
  /** Which written version was done (blocks.versions). */
  level?: VersionLevel
  /** Which number of a pair was used. */
  variant?: Variant
  /** Seconds each round took, in order. */
  splits_s?: number[]
  /** Kilos used, per row position — when they differ from the plan or the plan leaves them open. */
  weights?: Record<string, PerSet>
  /** What a set came to (its reps, calories or metres), per row position — for "as many as possible" and missed reps. */
  amounts?: Record<string, PerSet>
  note?: string
}

/** Defensive reader for `workout_sessions.block_results` (jsonb). */
export function readBlockResults(raw: unknown): Record<string, BlockResult> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return Object.fromEntries(Object.entries(raw).filter(([, v]) => !!v && typeof v === 'object' && !Array.isArray(v))) as Record<string, BlockResult>
}
