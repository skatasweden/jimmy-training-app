/**
 * Where a value sits against a requirement, for the bar on the gap page (Erik 2026-12-16): the
 * requirement is the middle of the bar, under it is to the left, over it to the right. This is
 * drawing only — whether an item is met, and how far off it is, comes from the server's gap.
 */

/** How far from the middle a value lands at the bar's end: 50 % under or over the requirement. */
const FULL_SCALE = 0.5
/** Keep the dot inside the bar even far from the requirement. */
const EDGE = 0.04

export interface BarPlace {
  /** 0 = the bar's left end, 0.5 = the requirement, 1 = the right end. */
  pos: number
  /** Signed share off the requirement: negative = under, positive = over (better than needed). */
  off: number
}

/**
 * `range` is the ability's whole span (max − min), used only when the requirement is 0 (a reach
 * test with a target of "the toes"): a share of zero means nothing, so a quarter of the span counts
 * as "far off" there instead.
 */
export function barPlace(value: number, target: number, better: 'higher' | 'lower', range: number): BarPlace {
  const denominator = target !== 0 ? Math.abs(target) : Math.max(range / 4, 1)
  const off = (better === 'higher' ? value - target : target - value) / denominator
  const scaled = Math.max(-1, Math.min(1, off / FULL_SCALE))
  const pos = Math.max(EDGE, Math.min(1 - EDGE, 0.5 + scaled / 2))
  return { pos, off }
}
