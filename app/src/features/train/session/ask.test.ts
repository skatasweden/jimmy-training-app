import { beforeEach, describe, expect, it } from 'vitest'
import i18n from '../../../locales'
import type { SnapshotRow } from '@/hooks/useSessions'
import type { SetTarget } from '@/hooks/useWorkouts'
import { askText } from '@/lib/coach'
import { cardAsk, roundAsk, roundSize } from './ask'

const row = (sets: SetTarget[], more: Record<string, unknown> = {}): SnapshotRow =>
  ({ position: 0, workout_exercise_id: 'w', exercise_id: 'e', exercise: { id: 'e', name: 'X', load_type: 'weight', movement_pattern: 'other' }, superset_group: null, prescription: { sets, ...more } }) as SnapshotRow
const body = { kind: 'bodyweight' as const }
const kg = (value: number) => ({ kind: 'kg' as const, value })
const zone = (time_s: number, value: number): SetTarget => ({ time_s, load: { kind: 'zone', value } })
const times = <T,>(n: number, x: T): T[] => Array.from({ length: n }, () => x)
const t = i18n.t.bind(i18n) as never
const plain = (o: { what: string; how: string }) => `${o.what} | ${o.how}`

describe('what an exercise asks for, in the words of a gym', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })

  it('cardAsk: how many of what, and how under it', () => {
    expect(plain(cardAsk(row(times(5, { reps: 8, load: kg(24) })), t, null, times(5, 120)))).toBe('5 set × 8 reps | 24 kg · vila 120 s')
    expect(plain(cardAsk(row([{ reps: 12, load: body }]), t, null, [null]))).toBe('12 reps | ')
    expect(cardAsk(row(times(3, { reps_range: { min: 8, max: 12 }, load: body })), t, null, times(3, 60)).what).toBe('3 set × 8–12 reps')
    expect(cardAsk(row(times(3, { time_s: 45, load: body })), t, null, times(3, 30)).what).toBe('3 set × 45 s')
    // sets that differ are listed, not multiplied
    expect(cardAsk(row([{ reps: 5, load: kg(60) }, { reps: 3, load: kg(70) }, { reps: 1, load: kg(80) }]), t, null, times(3, 180)).what).toBe('3 set: 5-3-1 reps')
  })

  it('intervals that take turns are rounds', () => {
    const alternating = row(Array.from({ length: 20 }, (_, i) => (i % 2 ? zone(15, 4) : zone(45, 2))))
    expect(roundSize(alternating)).toBe(2)
    expect(cardAsk(alternating, t, null, times(20, 0)).what).toBe('10 varv: 45 s lätt, 15 s hårt')
    // the same bout over and over is sets, and an odd one out makes no rounds
    expect(roundSize(row(times(8, zone(60, 4))))).toBe(1)
    expect(roundSize(row([zone(300, 1), ...times(5, zone(60, 4))]))).toBe(1)
  })

  it('roundAsk: one round of it, for a superset or a circuit', () => {
    expect(roundAsk(row(times(3, { reps: 15, load: kg(24) })), t, null)).toBe('15 × 24 kg')
    expect(roundAsk(row(times(3, { reps: 12, load: body })), t, null)).toBe('12 reps')
    expect(roundAsk(row(times(3, { time_s: 40, load: body })), t, null)).toBe('40 s')
  })

  it('askText: the body\'s own weight goes without saying', () => {
    expect(askText({ reps: 12, load: body }, t)).toBe('12 reps')
    expect(askText({ reps_range: { min: 8, max: 12 }, load: body }, t)).toBe('8–12 reps')
    expect(askText({ time_s: 45, load: body }, t)).toBe('45 s')
    expect(askText({ reps: 8, load: kg(60) }, t)).toBe('8 × 60 kg')
    expect(askText(null, t)).toBe('')
  })
})
