import type { TFunction } from 'i18next'
import type { SnapshotRow } from '@/hooks/useSessions'
import { targetOnly, targetText } from '@/lib/coach'
import { fmtSetLoad, restText } from '@/lib/prescription'
import { setForVariant, type Variant } from '@/lib/variant'
import { rowAsk } from '@/lib/wod'

/** How many sets make one round: 2 when 45 s easy and 15 s hard take turns, 1 when nothing repeats (or all are the same). */
export function roundSize(row: SnapshotRow): number {
  const sets = row.prescription.sets.map((s) => JSON.stringify([s.reps, s.reps_range, s.time_s, s.distance_m, s.calories, s.load]))
  for (let size = 2; size <= sets.length / 2; size++) {
    if (sets.length % size === 0 && new Set(sets.slice(0, size)).size > 1 && sets.every((s, i) => s === sets[i % size])) return size
  }
  return 1
}

/**
 * What an exercise asks for, the way it is said in a gym: "5 set × 8 reps" in the large, and how
 * ("24 kg · RPE 8 · vila 120 s") under it. Intervals that take turns are rounds: "10 varv: 45 s lätt,
 * 15 s hårt". `rests` = the rest that is played after each set (lib/superset.ts playedRests).
 */
export function cardAsk(row: SnapshotRow, t: TFunction, variant: Variant | null, rests: Array<number | null>): { what: string; how: string } {
  const sets = row.prescription.sets
  const n = sets.length
  if (n === 0) return { what: '', how: '' }
  const size = roundSize(row)
  const rest = restText(rests, t as never, size > 1 ? size : undefined)
  const { target, load, effort } = rowAsk(row.prescription, t as never, variant)
  if (size > 1) {
    const bouts = sets.slice(0, size).map((raw) => {
      const s = setForVariant(raw, variant)
      return s.load.kind === 'zone' ? `${targetOnly(s, t)} ${(fmtSetLoad(s, t as never) ?? '').toLowerCase()}` : targetText(s, t)
    })
    return { what: t('sessions:view.askRounds', { count: n / size, what: bouts.join(', ') }), how: [effort, rest].filter(Boolean).join(' · ') }
  }
  const counted = sets.every((s) => (s.reps !== undefined || !!s.reps_range) && !s.max)
  const what = !counted ? target : /^\d+$/.test(target) ? t('sessions:coach.repsCount', { count: Number(target) }) : t('sessions:view.reps', { what: target })
  const same = sets.every((s) => targetOnly(s, t) === targetOnly(sets[0], t))
  return {
    what: n === 1 ? what : t(same ? 'sessions:view.askSame' : 'sessions:view.askEach', { count: n, what }),
    how: [load, effort, rest].filter(Boolean).join(' · '),
  }
}

/** What an exercise asks for in one round of a superset, a circuit or a clock: "15 × 24 kg", "12 reps", "40 s", "5-3-1 · 60 → 70 kg". */
export function roundAsk(row: SnapshotRow, t: TFunction, variant: Variant | null): string {
  const sets = row.prescription.sets
  const { target, load, effort } = rowAsk(row.prescription, t as never, variant)
  if (!target) return ''
  const counted = sets.every((s) => (s.reps !== undefined || !!s.reps_range) && !s.max)
  const one = sets.every((s) => targetOnly(s, t) === targetOnly(sets[0], t))
  const what = !counted ? target : load ? target : /^\d+$/.test(target) ? t('sessions:coach.repsCount', { count: Number(target) }) : t('sessions:view.reps', { what: target })
  return [load ? `${what}${counted && one ? ' × ' : ' · '}${load}` : what, effort].filter(Boolean).join(' · ')
}
