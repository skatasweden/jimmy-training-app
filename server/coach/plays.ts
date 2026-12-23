/**
 * The coach script in words: one line per block saying how it will be played ("3 rounds: 3 reps
 * Front squat → straight on → 3 reps Back squat → rest 60 s (round 2: 300 s)"). For whoever wrote
 * the workout — an AI, and the person it talks to — to read back and see that it became right.
 * Built from the steps and nothing else, so it says exactly what the clocks do. English, with the
 * exercise names as they are; seconds everywhere, as in the data. Pure.
 */
import type { SetTarget } from '../workout/prescription.js'
import type { CoachBlock, CoachStep } from './script.js'

export interface CoachPlay {
  /** The rows of the block (their `position`) — the same as `blocks[].positions`. */
  positions: number[]
  text: string
}

const MAX_UNIT = { reps: 'reps', calories: 'cal', distance_m: 'm' } as const

/** What one set asks for, as number and unit. */
function amountOf(s: SetTarget): { n: string; unit: string } {
  const open = s.max ? MAX_UNIT[s.max] : null
  if (typeof s.reps === 'number') return { n: `${s.reps}${open ? '+' : ''}`, unit: 'reps' }
  if (s.reps_range) return { n: `${s.reps_range.min}–${s.reps_range.max}`, unit: 'reps' }
  if (typeof s.time_s === 'number') return { n: String(s.time_s), unit: open ? `s for max ${open}` : 's' }
  if (typeof s.distance_m === 'number') return { n: String(s.distance_m), unit: 'm' }
  if (typeof s.calories === 'number') return { n: String(s.calories), unit: 'cal' }
  return { n: 'max', unit: open ?? 'reps' }
}

/** The sets of a row in one go: "3 reps", "21/15/9 reps", "300 s / 400 m". */
function amounts(steps: readonly CoachStep[]): string {
  const all = steps.map((s) => amountOf(s.set))
  const say = (n: string, unit: string) => `${n} ${n === '1' && unit === 'reps' ? 'rep' : unit}`
  if (all.some((a) => a.unit !== all[0].unit)) return all.map((a) => say(a.n, a.unit)).join(' / ')
  return say(all.every((a) => a.n === all[0].n) ? all[0].n : all.map((a) => a.n).join('/'), all[0].unit)
}

/**
 * The rests at one place of the block: the most common one, then where it differs — "rest 60 s
 * (round 2: 300 s)". The very last step of the workout has no rest and is left out by the caller.
 */
function rests(at: ReadonlyArray<{ no: number; rest: number | null }>, word: 'round' | 'set'): string[] {
  if (at.length === 0) return []
  const byRest = new Map<number | null, number[]>()
  for (const { no, rest } of at) byRest.set(rest, [...(byRest.get(rest) ?? []), no])
  const usual = [...byRest].reduce((best, x) => (x[1].length > best[1].length ? x : best))[0]
  const say = (rest: number | null, short = false) => (rest === null ? 'no rest set' : rest === 0 ? 'straight on' : `${short ? '' : 'rest '}${rest} s`)
  const differs = [...byRest].filter(([rest]) => rest !== usual).map(([rest, nos]) => `${word}${nos.length > 1 ? 's' : ''} ${nos.join(', ')}: ${say(rest, !!usual)}`)
  return [`${say(usual)}${differs.length > 0 ? ` (${differs.join('; ')})` : ''}`]
}

const count = (n: number, word: 'round' | 'set') => `${n} ${word}${n === 1 ? '' : 's'}`

/** `once` = the rows done before the rounds or after them (prescription.once). It counts only in a block with a format, as in the steps. */
export function playsOf(blocks: readonly CoachBlock[], steps: readonly CoachStep[], once: ReadonlyMap<number, 'start' | 'end'>): CoachPlay[] {
  return blocks.flatMap((block) => {
    const mine = block.steps.map((i) => steps[i])
    const rows = [...new Set(mine.map((s) => s.position))].map((position) => mine.filter((s) => s.position === position))
    if (rows.length === 0) return []
    const onceOf = (row: CoachStep[]) => (block.format ? once.get(row[0].position) : undefined)
    const rounds = Math.max(0, ...rows.filter((r) => !onceOf(r)).map((r) => r.length))
    const part = (row: CoachStep[]): string => {
      const when = onceOf(row)
      const only = when ? ` (once, ${when === 'start' ? 'first' : 'last'})` : row.length < rounds ? ` (${row.length === 1 ? 'round 1' : `rounds 1–${row.length}`})` : ''
      return `${amounts(row)} ${row[0].exercise.name || `row ${row[0].position}`}${only}`
    }

    const f = block.format
    if (f) {
      const pause = f.rest_s ? `, rest ${f.rest_s} s between` : ''
      const head = f.format === 'amrap'
        ? `AMRAP ${f.windows ? `${f.windows} × ` : ''}${f.duration_s} s${f.windows ? pause : ''}`
        : f.format === 'emom'
          ? `Every ${f.every_s} s${f.alternate ? ' one exercise' : ''}, ${count(rounds, 'round')}${pause && `${pause} rounds`}`
          : `For time, ${count(rounds, 'round')}${f.time_cap_s ? `, cap ${f.time_cap_s} s` : ''}${pause && `${pause} rounds`}`
      return [{ positions: block.positions, text: `${head}: ${rows.map(part).join(' → ')}` }]
    }

    const word = block.group ? 'round' : 'set'
    const restsAt = (list: CoachStep[]) => rests(list.filter((s) => s.index !== steps.length - 1).map((s) => ({ no: s.set_number, rest: s.rest_after_s })), word)
    // the last step of a round rests after the round, whichever exercise it is
    const endsRound = (s: CoachStep) => !block.group || steps[s.index + 1]?.round !== s.round || !block.steps.includes(s.index + 1)
    const text = rows.flatMap((row, i) => [part(row), ...(i < rows.length - 1 ? restsAt(row.filter((s) => !endsRound(s))) : [])])
    return [{ positions: block.positions, text: `${count(rounds, word)}: ${[...text, ...restsAt(mine.filter(endsRound))].join(' → ')}` }]
  })
}
