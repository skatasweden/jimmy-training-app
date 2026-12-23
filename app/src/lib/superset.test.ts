import { beforeAll, describe, expect, it } from 'vitest'
import i18n from '@/locales'
import type { Prescription, SetTarget, WorkoutBlocks, WorkoutRow } from '@/hooks/useWorkouts'
import { buildCoachScript, type CoachRow } from '../../../server/coach/script'
import { draftFromRow, prescriptionFromDraft, withSetCount, type RowDraft } from './prescription'
import { canMove, joinRows, moveRow, playedRests, removeRow, reorderRows, splitRows, supersetWords } from './superset'

const t = ((k: string, o?: Record<string, unknown>) => i18n.t(k, o as never)) as never as (k: string, o?: Record<string, unknown>) => string

const sets = (rests: Array<number | null>, reps = 3): SetTarget[] => rests.map((r) => ({ reps, load: { kind: 'percent_rm', value: 80, rm_reps: 1 }, ...(r === null ? {} : { rest_s: r }) }))
const row = (name: string, group: string | null, prescription: Prescription, position = 0): WorkoutRow => ({ id: name, position, exercise_id: name, superset_group: group, prescription, exercise: { id: name, name, load_type: 'weight', movement_pattern: 'squat', deleted: false } })
/** `[name, letter, the row's rest, how many sets, the sets' own rests]` */
type Short = [string, string | null, number | null, number?, Array<number | null>?]
const make = (list: Short[]): WorkoutRow[] => list.map(([name, group, rest, count = 3, own], i) => row(name, group, { sets: sets(own ?? Array.from({ length: count }, () => null)), ...(rest === null ? {} : { rest_s: rest }) }, i))
const drafts = (list: Short[]): RowDraft[] => make(list).map(draftFromRow)
/** What a list came to: name, letter, the row's rest — and the sets' own rests when there are any. */
const seen = (list: RowDraft[]) => list.map((d) => {
  const p = prescriptionFromDraft(d)
  const own = p.sets.map((s) => s.rest_s ?? null)
  return [d.key, d.superset_group || null, p.rest_s ?? null, ...(own.some((r) => r !== null) ? [own] : [])]
})
/** The rests the server's coach script plays, per row and set. */
const script = (rows: WorkoutRow[], blocks?: WorkoutBlocks) => {
  const { steps } = buildCoachScript(rows as CoachRow[], null, undefined, null, blocks as never)
  return rows.map((r) => steps.filter((s) => s.position === r.position).sort((a, b) => a.set_number - b.set_number).map((s) => s.rest_after_s))
}

describe('playedRests — the rests a person is shown are the ones the coach script plays', () => {
  it('for straight rows and supersets, with rests on the row, on the sets, on neither, and rows of different length', () => {
    const cases: Short[][] = [
      [['front', 'A', 0], ['back', 'A', 60]],
      [['front', 'A', null], ['back', 'A', null], ['bench', null, 90]],
      [['front', 'A', 30], ['back', 'A', 60, 3, [null, 300, null]], ['bench', null, null, 2]],
      [['front', 'A', 0, 5], ['back', 'A', 120, 3], ['bench', null, 60]],
      [['front', 'A', 0, 5, [null, null, null, 45, null]], ['back', 'A', null, 3, [60, 300, 90]]],
      [['front', 'A', 0, 1], ['back', 'A', 120, 4]],
      [['front', 'a', 0], ['plank', null, 20], ['back', 'A ', 60]],
      [['bench', null, 60, 4, [180, 300, null, 0]], ['one', 'A1', 0], ['two', 'A2', 90]],
    ]
    for (const c of cases) expect(playedRests(make(c)), JSON.stringify(c)).toEqual(script(make(c)))
  })

  it('and for many more, made up at random', () => {
    let seed = 7
    const pick = <X,>(list: X[]): X => list[(seed = (seed * 48271) % 2147483647) % list.length]
    for (let n = 0; n < 300; n++) {
      const list = Array.from({ length: pick([1, 2, 3, 4, 5]) }, (_, i): Short => {
        const count = pick([1, 2, 3, 5])
        return [`r${i}`, pick([null, 'A', 'A', 'B']), pick([null, 0, 30, 60]), count, pick([0, 1]) ? Array.from({ length: count }, () => pick([null, 0, 45, 300])) : undefined]
      })
      expect(playedRests(make(list)), JSON.stringify(list)).toEqual(script(make(list)))
    }
  })

  it('a block with a clock has no rests of its own', () => {
    expect(playedRests(make([['a', 'A', 60], ['b', 'A', 60], ['c', null, 60, 2]]), { A: { format: 'for_time' } })).toEqual([[], [], [60, null]])
  })
})

describe('supersetWords — one superset in words', () => {
  beforeAll(async () => { await i18n.changeLanguage('sv') })
  const words = (list: Short[], opts = {}) => {
    const w = supersetWords(make(list), t, opts)
    return [w.title, ...w.lines.flatMap((l) => [[l.target, l.row.exercise!.name, l.load, l.rounds].filter(Boolean).join(' '), l.then]), w.after].filter(Boolean)
  }

  it('rounds, the exercises in order, straight on, and the rest after the round', () => {
    expect(words([['Front', 'A', 0], ['Back', 'A', 60]])).toEqual(['Superset · 3 varv', '3 Front 80 % av 1RM', 'direkt till', '3 Back 80 % av 1RM', 'vila 60 s efter varvet'])
  })

  it('a rest between the exercises, and one that differs from round to round', () => {
    expect(words([['Front', 'A', 30], ['Back', 'A', 60, 3, [null, 300, null]]])).toEqual(['Superset · 3 varv', '3 Front 80 % av 1RM', 'vila 30 s', '3 Back 80 % av 1RM', 'vila 60/300/60 s efter varvet'])
    // the last exercise of the workout: nothing rests after its last round
    expect(words([['Front', 'A', null, 3, [0, 45, 0]], ['Back', 'A', 60, 3, [null, 300, null]]], { last: true }).filter((w) => String(w).startsWith('vila'))).toEqual(['vila 0/45/0 s', 'vila 60/300 s efter varvet'])
  })

  it('an exercise with fewer sets says in which rounds it is done; the round still ends with the rest', () => {
    expect(words([['Front', 'A', 0, 5], ['Back', 'A', 120, 3]])).toEqual(['Superset · 5 varv', '3 Front 80 % av 1RM', 'direkt till', '3 Back 80 % av 1RM varv 1–3', 'vila 120 s efter varvet'])
    expect(words([['Front', 'A', 0, 1], ['Back', 'A', 0, 2]])).toEqual(['Superset · 2 varv', '3 Front 80 % av 1RM varv 1', 'direkt till', '3 Back 80 % av 1RM', 'utan vila mellan varven'])
    // nothing prescribed after the round: nothing is claimed
    expect(words([['Front', 'A', null], ['Back', 'A', null]]).at(-1)).toBe('3 Back 80 % av 1RM')
  })
})

describe('building a superset', () => {
  it('join: the two rows get a letter of their own, go straight on, and rest after the round as the last one did', () => {
    expect(seen(joinRows(drafts([['front', null, 60], ['back', null, 120], ['bench', null, 60]]), 0))).toEqual([['front', 'A', 0], ['back', 'A', 120], ['bench', null, 60]])
    // a letter that is taken — by other rows, or by a clock that is still remembered — is not reused
    expect(seen(joinRows(drafts([['x', 'A', 0], ['y', 'A', 60], ['front', null, 60], ['back', null, 60]]), 2)).map((r) => r[1])).toEqual(['A', 'A', 'B', 'B'])
    expect(seen(joinRows(drafts([['front', null, 60], ['back', null, 60]]), 0, { A: { format: 'amrap', duration_s: 720 } })).map((r) => r[1])).toEqual(['B', 'B'])
    // "A1" and "A2" are two letters: joined they share one
    expect(seen(joinRows(drafts([['front', 'A1', 0], ['back', 'A2', 120]]), 0))).toEqual([['front', 'A', 0], ['back', 'A', 120]])
    // the last one has no rest: the superset keeps the one there is
    expect(seen(joinRows(drafts([['front', null, 90], ['back', null, null]]), 0))).toEqual([['front', 'A', 0], ['back', 'A', 90]])
  })

  it('join: a third exercise keeps the rests the superset already had, also when they differ', () => {
    const own = [60, 300, 60]
    expect(seen(joinRows(drafts([['front', 'A', 30], ['back', 'A', null, 3, own], ['pull', null, 60]]), 1))).toEqual([['front', 'A', 30], ['back', 'A', 0], ['pull', 'A', null, own]])
    expect(seen(joinRows(drafts([['pull', null, 60], ['front', 'A', 30], ['back', 'A', null, 3, own]]), 0))).toEqual([['pull', 'A', 0], ['front', 'A', 30], ['back', 'A', null, own]])
    expect(seen(joinRows(drafts([['a', 'A', 0], ['b', 'A', 60], ['c', 'B', 15], ['d', 'B', 90]]), 1))).toEqual([['a', 'A', 0], ['b', 'A', 0], ['c', 'A', 15], ['d', 'A', 90]])
  })

  it('join into a block with a clock: the clock stays and decides the rest', () => {
    const clock: WorkoutBlocks = { B: { format: 'for_time' } }
    expect(seen(joinRows(drafts([['x', null, 60], ['y', 'B', null]]), 0, clock))).toEqual([['x', 'B', null], ['y', 'B', null]])
    expect(seen(joinRows(drafts([['x', 'A', 0], ['y', 'A', 60], ['z', 'B', null]]), 1, clock)).map((r) => r[1])).toEqual(['B', 'B', 'B'])
  })

  it('split: both halves rest as the round did; one row alone is an ordinary exercise again', () => {
    expect(seen(splitRows(drafts([['front', 'A', 0], ['back', 'A', 120]]), 0))).toEqual([['front', null, 120], ['back', null, 120]])
    expect(seen(splitRows(drafts([['a', 'A', 0], ['b', 'A', 15], ['c', 'A', 20], ['d', 'A', 90]]), 1))).toEqual([['a', 'A', 0], ['b', 'A', 90], ['c', 'B', 20], ['d', 'B', 90]])
    // out of a block with a clock: the larger half keeps it, the others get rests to start from
    const emom: WorkoutBlocks = { A: { format: 'emom', every_s: 60 } }
    expect(seen(splitRows(drafts([['a', 'A', null], ['b', 'A', null], ['c', 'A', null]]), 0, emom))).toEqual([['a', null, 60], ['b', 'A', null], ['c', 'A', null]])
    expect(seen(splitRows(drafts([['a', 'A', null], ['b', 'A', null], ['c', 'A', null], ['d', 'A', null]]), 1, emom))).toEqual([['a', 'A', null], ['b', 'A', null], ['c', 'B', 0], ['d', 'B', 60]])
  })

  const setsIn = (list: RowDraft[]) => list.map((d) => [d.key, d.superset_group || null, prescriptionFromDraft(d).sets.length])
  const amrap: WorkoutBlocks = { A: { format: 'amrap', duration_s: 720 } }

  it('split: the clock stays with what is done in rounds, never with only a buy-in or a finisher', () => {
    const forTime: WorkoutBlocks = { A: { format: 'for_time' } }
    const once = (list: RowDraft[], key: string, when: 'start' | 'end') => list.map((d) => (d.key === key ? { ...d, once: when } : d))
    const buyIn = once(drafts([['run', 'A', null, 1], ['row', 'A', null, 1], ['thruster', 'A', null]]), 'run', 'start')
    expect(setsIn(splitRows(buyIn, 0, forTime))).toEqual([['run', null, 1], ['row', 'A', 1], ['thruster', 'A', 3]])
    expect(setsIn(splitRows(once(buyIn, 'row', 'start'), 1, forTime))).toEqual([['run', 'B', 1], ['row', 'B', 1], ['thruster', 'A', 3]])
    const finisher = once(drafts([['thruster', 'A', null], ['row', 'A', null, 1], ['run', 'A', null, 1]]), 'run', 'end')
    expect(setsIn(splitRows(once(finisher, 'row', 'end'), 0, forTime))).toEqual([['thruster', 'A', 3], ['row', 'B', 1], ['run', 'B', 1]])
  })

  it('an exercise that comes into a block with a clock is in every round of it: one set in an AMRAP, the rounds of the others otherwise', () => {
    expect(setsIn(joinRows(drafts([['hopp', 'A', null, 1], ['armh', 'A', null, 1], ['burpees', null, 60]]), 1, amrap))).toEqual([['hopp', 'A', 1], ['armh', 'A', 1], ['burpees', 'A', 1]])
    expect(setsIn(joinRows(drafts([['thruster', 'A', null, 5], ['burpees', null, 60]]), 0, { A: { format: 'for_time' } }))).toEqual([['thruster', 'A', 5], ['burpees', 'A', 5]])
    // dragged in; and out of a clock into an ordinary superset
    const list = drafts([['hopp', 'A', null, 1], ['armh', 'A', null, 1], ['burpees', null, 60], ['front', 'B', 0], ['back', 'B', 90]])
    const inside = reorderRows(list, ['hopp', 'burpees', 'armh', 'front', 'back'], 'burpees', amrap)
    expect(setsIn(inside).slice(0, 3)).toEqual([['hopp', 'A', 1], ['burpees', 'A', 1], ['armh', 'A', 1]])
    expect(seen(inside)[1]).toEqual(['burpees', 'A', null])
    expect(setsIn(reorderRows(inside, ['hopp', 'armh', 'front', 'burpees', 'back'], 'burpees', amrap))).toEqual([['hopp', 'A', 1], ['armh', 'A', 1], ['front', 'B', 3], ['burpees', 'B', 3], ['back', 'B', 3]])
    // sets that differ are the writer's own: they are left as they are
    const varied = drafts([['hopp', 'A', null, 1], ['burpees', null, 60]]).map((d) => (d.key === 'burpees' ? { ...d, uniform: false } : d))
    expect(setsIn(joinRows(varied, 0, amrap))).toEqual([['hopp', 'A', 1], ['burpees', 'A', 3]])
  })

  it('a join into an AMRAP is taken back with one tap: the clock stays where it was, and the exercise has its own number of sets again', () => {
    const list = drafts([['knaboj', null, 120], ['burpees', 'A', null, 1], ['pullups', 'A', null, 1]])
    const back = (l: RowDraft[]) => setsIn(splitRows(joinRows(l, 0, amrap), 0, amrap))
    expect(back(list)).toEqual([['knaboj', null, 3], ['burpees', 'A', 1], ['pullups', 'A', 1]])
    // two sets, though the draft still remembers a third
    expect(back(list.map((d, i) => (i === 0 ? withSetCount(d, 2) : d)))[0]).toEqual(['knaboj', null, 2])
    // dragged out instead
    const joined = joinRows([...list, ...drafts([['bench', null, 60]])], 0, amrap)
    expect(setsIn(reorderRows(joined, ['burpees', 'pullups', 'bench', 'knaboj'], 'knaboj', amrap))).toEqual([['burpees', 'A', 1], ['pullups', 'A', 1], ['bench', null, 3], ['knaboj', null, 3]])
  })

  it('moving an exercise inside its superset leaves the rests where they are', () => {
    expect(seen(moveRow(drafts([['front', 'A', 0], ['back', 'A', 120], ['row', null, 60]]), 'front', 1))).toEqual([['back', 'A', 0], ['front', 'A', 120], ['row', null, 60]])
    expect(seen(reorderRows(drafts([['a', 'A', 0], ['b', 'A', 30], ['c', 'A', null, 3, [60, 300, 60]]]), ['c', 'a', 'b'], 'c'))).toEqual([['c', 'A', 0], ['a', 'A', 30], ['b', 'A', null, [60, 300, 60]]])
  })

  it('one step past the edge: the superset moves as one, and an ordinary exercise steps over it', () => {
    const list = drafts([['front', 'A', 0], ['back', 'A', 120], ['row', null, 60]])
    expect(seen(moveRow(list, 'back', 1))).toEqual([['row', null, 60], ['front', 'A', 0], ['back', 'A', 120]])
    expect(seen(moveRow(list, 'row', -1))).toEqual([['row', null, 60], ['front', 'A', 0], ['back', 'A', 120]])
    expect([canMove(list, 'front', -1), canMove(list, 'back', 1), canMove(list, 'back', -1), canMove(list, 'row', 1), canMove(list, 'row', -1)]).toEqual([false, true, true, false, true])
    expect(moveRow(list, 'front', -1)).toBe(list)
  })

  it('dragged: into a superset it is part of it, out of it the round rest comes along and the one left behind keeps it', () => {
    const list = drafts([['front', 'A', 0], ['back', 'A', 120], ['row', null, 60], ['bench', null, 90]])
    expect(seen(reorderRows(list, ['front', 'row', 'back', 'bench'], 'row'))).toEqual([['front', 'A', 0], ['row', 'A', 0], ['back', 'A', 120], ['bench', null, 90]])
    expect(seen(reorderRows(list, ['back', 'row', 'bench', 'front'], 'front'))).toEqual([['back', null, 120], ['row', null, 60], ['bench', null, 90], ['front', null, 120]])
    expect(seen(reorderRows(list, ['front', 'back', 'bench', 'row'], 'row'))).toEqual([['front', 'A', 0], ['back', 'A', 120], ['bench', null, 90], ['row', null, 60]])
    // the same new order, but the superset's last exercise was the one dragged: it leaves
    expect(seen(reorderRows(list, ['front', 'row', 'back', 'bench'], 'back'))).toEqual([['front', null, 120], ['row', null, 60], ['back', null, 120], ['bench', null, 90]])
    // from one superset into another
    expect(seen(reorderRows(drafts([['a', 'A', 0], ['b', 'A', 60], ['c', 'A', 90], ['x', 'B', 0], ['y', 'B', 45]]), ['b', 'c', 'x', 'a', 'y'], 'a'))).toEqual([['b', 'A', 60], ['c', 'A', 90], ['x', 'B', 0], ['a', 'B', 0], ['y', 'B', 45]])
    expect(reorderRows(list, list.map((d) => d.key), 'front')).toBe(list)
  })

  it('removing one: the round rest stays, and a single exercise left is an ordinary one that has it — unless it has a clock', () => {
    expect(seen(removeRow(drafts([['front', 'A', 0], ['back', 'A', 120], ['row', null, 60]]), 'back'))).toEqual([['front', null, 120], ['row', null, 60]])
    expect(seen(removeRow(drafts([['front', 'A', 0], ['back', 'A', 120]]), 'front'))).toEqual([['back', null, 120]])
    expect(seen(removeRow(drafts([['a', 'A', 0], ['b', 'A', 30], ['c', 'A', 120]]), 'c'))).toEqual([['a', 'A', 0], ['b', 'A', 120]])
    expect(seen(removeRow(drafts([['a', 'A', null], ['b', 'A', null]]), 'b', { A: { format: 'for_time' } }))).toEqual([['a', 'A', null]])
    expect(seen(removeRow(drafts([['a', null, 60], ['b', null, 90]]), 'a'))).toEqual([['b', null, 90]])
  })

  it('a letter spread over the list (written through the API) is put together the way it is played, the first time the order changes', () => {
    const list = drafts([['a', 'A', 0], ['x', null, 60], ['b', 'A', 90], ['y', null, 60]])
    expect(seen(moveRow(list, 'y', -1)).map((r) => r[0])).toEqual(['a', 'b', 'y', 'x'])
  })

  it('what the editor cannot express gets its rest too, and keeps the rest of itself', () => {
    const mixed: Prescription = { sets: [{ time_s: 60, load: { kind: 'zone', value: 2 } }, { distance_m: 400, load: { kind: 'zone', value: 4 } }], rest_s: 45, notes: 'Lugnt.', notes_translations: { en: 'Easy.' } }
    const joined = joinRows([row('run', null, mixed), ...make([['back', null, 120, 2]])].map(draftFromRow), 0)
    expect(prescriptionFromDraft(joined[0])).toEqual({ ...mixed, rest_s: 0 })
  })
})
