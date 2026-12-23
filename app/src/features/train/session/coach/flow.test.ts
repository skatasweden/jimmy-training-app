import { describe, expect, it } from 'vitest'
import type { CoachStep, SnapshotRow } from '@/hooks/useSessions'
import type { SetTarget } from '@/hooks/useWorkouts'
import { goEndingWith, goInHand, keyOf, lacksCount, nextOpen, restAfter, restBeforeNext, roundEndedBy, roundsOf, sameBlock, withAdded } from './flow'

/** Steps as the server scripts them: [position, set, rest after, group]. */
type Written = [position: number, set: number, rest: number | null, group?: string]
const set = (more: Partial<SetTarget> = {}): SetTarget => ({ reps: 5, load: { kind: 'free' }, ...more })
const script = (...list: Written[]): CoachStep[] => list.map(([position, set_number, rest_after_s, group = null], index) => ({
  index, position, set_number, set_count: list.filter((x) => x[0] === position).length, group, round: group ? set_number : null,
  exercise: { id: `ex${position}`, name: `Ex ${position}` }, set: set(), work_s: null, rest_after_s, guide: null,
}))
const row = (position: number, rest_s: number | null) => ({ position, prescription: { sets: [set()], rest_s } }) as unknown as SnapshotRow
const keys = (steps: CoachStep[]) => steps.map(keyOf)

// a superset A of rows 0 and 1, two rounds, then row 2 alone
const superset = script([0, 1, 0, 'A'], [1, 1, 90, 'A'], [0, 2, 0, 'A'], [1, 2, 90, 'A'], [2, 1, 120], [2, 2, null])
const rows = [row(0, 0), row(1, 90), row(2, 120)]
const at = (key: string, steps = superset) => steps.find((st) => keyOf(st) === key)!
const openBut = (...done: string[]) => (st: CoachStep) => !done.includes(keyOf(st))

describe('flow — where a session goes from a set', () => {
  it('a block is one exercise, or every exercise of a superset', () => {
    expect(sameBlock(at('0:1'), at('1:2'))).toBe(true)
    expect(sameBlock(at('2:1'), at('2:2'))).toBe(true)
    expect(sameBlock(at('1:2'), at('2:1'))).toBe(false)
  })

  it('nextOpen: what is left of the same block first, then what comes after it, then what was left behind', () => {
    expect(keyOf(nextOpen(superset, null, openBut())!)).toBe('0:1')
    expect(keyOf(nextOpen(superset, at('0:1'), openBut('0:1'))!)).toBe('1:1')
    expect(keyOf(nextOpen(superset, at('1:1'), openBut('1:1'))!)).toBe('0:1') // begun with its second exercise
    expect(keyOf(nextOpen(superset, at('1:2'), openBut('0:1', '1:1', '0:2', '1:2'))!)).toBe('2:1')
    expect(keyOf(nextOpen(superset, at('2:2'), openBut('2:1', '2:2'))!)).toBe('0:1')
    expect(nextOpen(superset, at('2:2'), () => false)).toBeNull()
  })

  it('restAfter: what the script says; the very last step, which it gives none, rests as it is written', () => {
    expect(restAfter(at('0:1'), rows)).toBe(0)
    expect(restAfter(at('1:1'), rows)).toBe(90)
    expect(restAfter(at('2:2'), rows)).toBe(120)
    expect(restAfter({ ...at('2:2'), set: set({ rest_s: 45 }) }, rows)).toBe(45)
    expect(restAfter(at('2:2'), [row(2, null)])).toBeNull()
  })

  it('restAfter: a superset whose last row has fewer sets ends the workout: what is done after it all the same rests as the round does', () => {
    const inA = (position: number, rest_s: number | null, sets = [set()]) => ({ position, superset_group: ' a ', prescription: { sets, rest_s } }) as unknown as SnapshotRow
    const uneven = script([0, 1, 0, 'A'], [1, 1, 120, 'A'], [0, 2, null, 'A'])
    const last = at('0:2', uneven)
    expect(restAfter(last, [inA(0, 0), inA(1, 120), row(2, 60)])).toBe(120)
    expect(restAfter(last, [inA(1, 120), inA(0, 0)])).toBe(120) // whatever order the rows are listed in
    expect(restAfter(last, [inA(0, 0), inA(1, null, [set({ rest_s: 30 }), set({ rest_s: 90 })])])).toBe(90)
    expect(restAfter({ ...last, set: set({ rest_s: 45 }) }, [inA(0, 0), inA(1, 120)])).toBe(45)
    expect(restAfter(last, [inA(0, 15), inA(1, null)])).toBe(15)
    // the added rounds rest like it
    const plan = withAdded(uneven, [{ position: 0, set_number: 3 }, { position: 0, set_number: 4 }], [inA(0, 0), inA(1, 120)])
    expect(plan.slice(3).map((st) => st.rest_after_s)).toEqual([120, 120])
  })

  it('withAdded: nothing added = the script itself', () => {
    expect(withAdded(superset, [], rows)).toBe(superset)
  })

  it('withAdded: a set added to each exercise of a superset is one more round of it, before the next exercise', () => {
    const plan = withAdded(superset, [{ position: 1, set_number: 3 }, { position: 0, set_number: 3 }].sort((a, b) => a.position - b.position), rows)
    expect(keys(plan)).toEqual(['0:1', '1:1', '0:2', '1:2', '0:3', '1:3', '2:1', '2:2'])
    expect(plan.slice(4, 6).map((st) => [st.round, st.set_count, st.rest_after_s])).toEqual([[3, 3, 0], [3, 3, 90]])
  })

  it('withAdded: a set added to one of them only, and one after the last exercise', () => {
    const plan = withAdded(superset, [{ position: 0, set_number: 3 }, { position: 2, set_number: 3 }], rows)
    expect(keys(plan)).toEqual(['0:1', '1:1', '0:2', '1:2', '0:3', '2:1', '2:2', '2:3'])
    expect(at('0:3', plan).rest_after_s).toBe(90) // the round is over: it rests as a round does
    expect(at('2:3', plan)).toMatchObject({ round: null, rest_after_s: 120, guide: null })
  })

  it('withAdded: in a superset where one exercise has more sets, the added round comes after all of them, one set of each', () => {
    // Ex 0 has three sets, Ex 1 two: the added ones are number 4 and number 3, and still the same round
    const uneven = script([0, 1, 30, 'A'], [1, 1, 90, 'A'], [0, 2, 30, 'A'], [1, 2, 90, 'A'], [0, 3, 90, 'A'], [2, 1, null])
    const plan = withAdded(uneven, [{ position: 0, set_number: 4 }, { position: 1, set_number: 3 }, { position: 0, set_number: 5 }, { position: 1, set_number: 4 }], rows)
    expect(plan.slice(5).map((st) => [keyOf(st), st.round, st.rest_after_s])).toEqual([['0:4', 4, 30], ['1:3', 4, 90], ['0:5', 5, 30], ['1:4', 5, 90], ['2:1', null, null]])
    expect(roundsOf(plan, plan[0])).toBe(5)
    expect(roundsOf(plan, plan.at(-1)!)).toBe(0)
  })

  describe('goInHand: what one tap ticks', () => {
    const go = (steps: CoachStep[], key: string, ...answered: string[]) => keys(goInHand(steps, at(key, steps), openBut(...answered)))
    const clocked = (steps: CoachStep[], ...timed: string[]) => steps.map((st) => (timed.includes(keyOf(st)) ? { ...st, work_s: 40 } : st))
    const three = script([0, 1, 0, 'A'], [1, 1, 0, 'A'], [2, 1, 60, 'A'], [0, 2, 0, 'A'], [1, 2, 0, 'A'], [2, 2, null, 'A'])

    it('every open set of the round that is done straight on, in order; never the next round', () => {
      expect(go(superset, '0:1')).toEqual(['0:1', '1:1'])
      expect(go(superset, '1:1')).toEqual(['0:1', '1:1']) // whichever of them is named
      expect(go(three, '0:1')).toEqual(['0:1', '1:1', '2:1'])
      expect(go(three, '0:2')).toEqual(['0:2', '1:2', '2:2'])
    })

    it('a rest between two exercises ends it, also when the set before the rest is already answered', () => {
      const resting = script([0, 1, 0, 'A'], [1, 1, 45, 'A'], [2, 1, 60, 'A'], [0, 2, null, 'A'])
      expect(go(resting, '0:1')).toEqual(['0:1', '1:1'])
      expect(go(resting, '2:1')).toEqual(['2:1'])
      expect(go(resting, '0:1', '1:1')).toEqual(['0:1'])
    })

    it('sets already answered are passed; a set taken in hand again is alone', () => {
      expect(go(three, '0:1', '1:1')).toEqual(['0:1', '2:1'])
      expect(go(three, '1:1', '1:1')).toEqual(['1:1'])
    })

    it('a set with a clock is alone, and the ones before and after it are goes of their own', () => {
      expect(go(clocked(three, '1:1'), '0:1')).toEqual(['0:1'])
      expect(go(clocked(three, '1:1'), '1:1')).toEqual(['1:1'])
      expect(go(clocked(three, '1:1'), '2:1')).toEqual(['2:1'])
      // … once it is done, the two around it can be ticked together
      expect(go(clocked(three, '1:1'), '0:1', '1:1')).toEqual(['0:1', '2:1'])
    })

    it('outside a superset a set is always alone, also with no rest after it', () => {
      expect(go(script([0, 1, 0], [0, 2, 0]), '0:1')).toEqual(['0:1'])
    })
  })

  it('restBeforeNext: the rest of the set, or of the sets after it in the round that are already answered', () => {
    const rest = (done: string, ...answered: string[]) => restBeforeNext(superset, at(done), openBut(done, ...answered), rows)
    expect(rest('0:1')).toBe(0) // straight on to 1:1
    expect(rest('0:1', '1:1')).toBe(90) // 1:1 was skipped or done first: the round is over
    expect(rest('1:1')).toBe(90)
    const between = script([0, 1, 120, 'A'], [1, 1, 30, 'A'], [0, 2, null, 'A'])
    expect(restBeforeNext(between, at('0:1', between), openBut('0:1', '1:1'), rows)).toBe(120) // never shorter than its own
    const unwritten = script([0, 1, 0, 'A'], [1, 1, null, 'A'], [0, 2, null, 'A'])
    expect(restBeforeNext(unwritten, at('0:1', unwritten), openBut('0:1', '1:1'), [row(0, 0), row(1, null)])).toBeNull()
  })

  it('roundEndedBy: the last set that was done in a round that a skip has ended', () => {
    const ended = (skipped: string, answered: string[], done: string[]) => {
      const st = roundEndedBy(superset, at(skipped), openBut(...answered), (x) => done.includes(keyOf(x)))
      return st && keyOf(st)
    }
    expect(ended('1:1', ['0:1', '1:1'], ['0:1'])).toBe('0:1')
    expect(ended('0:1', ['0:1'], [])).toBeNull() // 1:1 is still to do
    expect(ended('1:1', ['0:1', '1:1'], [])).toBeNull() // the whole round was skipped
    expect(ended('2:1', ['2:1'], [])).toBeNull() // no superset, no round
  })

  it('goEndingWith: back to the last rest inside the same block', () => {
    expect(keys(goEndingWith(superset, at('1:2')))).toEqual(['0:2', '1:2'])
    expect(keys(goEndingWith(superset, at('0:2')))).toEqual(['0:2'])
    expect(keys(goEndingWith(script([0, 1, 0], [0, 2, 0], [1, 1, 0]), at('1:1', script([0, 1, 0], [0, 2, 0], [1, 1, 0]))))).toEqual(['1:1'])
  })

  it('lacksCount: only "as many as possible", only when it is logged without its number (0 is a number)', () => {
    const max = { ...at('2:1'), set: set({ max: 'reps', reps: undefined }) }
    expect(lacksCount(max, { reps: null })).toBe(true)
    expect(lacksCount(max, {})).toBe(true)
    expect(lacksCount(max, { reps: 0 })).toBe(false)
    expect(lacksCount(max, undefined)).toBe(false)
    expect(lacksCount(at('2:1'), { reps: null })).toBe(false)
  })
})
