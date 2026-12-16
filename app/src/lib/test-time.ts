import { formatClock } from '@/lib/coach'
import { parseNum } from '@/lib/session'

/**
 * Times in seconds that read better as a clock (a 2000 m row, Fran, a wall sit): from 100 s a value
 * in `s` is shown as "7:45" and can be typed as "7:45". Shorter times stay plain seconds ("17,8 s").
 */
export const CLOCK_FROM_S = 100

export function isClock(value: number, unit: string): boolean {
  return unit === 's' && value >= CLOCK_FROM_S
}

/** "7:45" or "7:45:10" as seconds; a plain number as itself; null when it is neither. */
export function parseTestValue(raw: string): number | null {
  const clean = raw.trim().replace('−', '-')
  const m = /^(?:(\d+):)?(\d+):(\d{1,2})$/.exec(clean)
  if (m) {
    const secs = Number(m[3])
    if (secs >= 60) return null
    return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + secs
  }
  return parseNum(clean)
}

export { formatClock }
