import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import i18n from '../../../locales'
import type { WorkoutBlocks } from '@/hooks/useWorkouts'
import { newDraft, prescriptionFromDraft, withSetCount, type RowDraft } from '@/lib/prescription'
import { BlockFormats, blocksInUse } from './BlockFormats'

vi.mock('@/hooks/useExerciseName', () => ({ useExerciseName: () => (e: { name: string } | null | undefined) => e?.name ?? '' }))

const draft = (name: string, group = ''): RowDraft => {
  const d = newDraft({ id: name, name, load_type: 'bodyweight' })
  return { ...d, superset_group: group, sets: d.sets.map((s) => ({ ...s, value: '10' })) }
}
let saved: { drafts: RowDraft[]; blocks: WorkoutBlocks }
function Host({ drafts, blocks = {} }: { drafts: RowDraft[]; blocks?: WorkoutBlocks }) {
  const [state, setState] = useState({ drafts, blocks })
  saved = state
  return <BlockFormats drafts={state.drafts} blocks={state.blocks} onChange={(b, d) => setState((s) => ({ blocks: b, drafts: d ?? s.drafts }))} />
}
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } })
const pick = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const setsOf = () => saved.drafts.map((d) => prescriptionFromDraft(d).sets.length)

describe('BlockFormats — a clock around the exercises', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })
  afterEach(cleanup)

  it('one tap makes the whole workout a block for time; rounds are the sets of every row, the cap is minutes', () => {
    render(<Host drafts={[draft('Boxhopp'), draft('Löpning')]} />)
    fireEvent.click(screen.getByTestId('block-make'))
    expect(saved.drafts.map((d) => d.superset_group)).toEqual(['A', 'A'])
    expect(saved.blocks).toEqual({ A: { format: 'for_time' } })
    type('Varv', '5')
    type('Tidstak (min)', '12,5')
    expect(setsOf()).toEqual([5, 5])
    expect(saved.blocks.A).toEqual({ format: 'for_time', time_cap_s: 750 })
    expect(screen.getByTestId('block-line-A').textContent).toBe('På tid · 5 varv · tidstak 12:30 min')
    type('Tidstak (min)', '')
    expect(saved.blocks.A).toEqual({ format: 'for_time' })
  })

  it('AMRAP: the rows become one round; windows bring the rest between them; the goal follows along to another format', () => {
    render(<Host drafts={[draft('Boxhopp', 'A'), draft('Löpning', 'a')]} />)
    pick('AMRAP')
    expect(setsOf()).toEqual([1, 1])
    expect(saved.blocks.A).toEqual({ format: 'amrap', duration_s: 720 })
    type('Längd (min)', '4')
    type('Omgångar', '3')
    type('Vila emellan (s)', '90')
    type('Mål', '3 varv per omgång')
    expect(saved.blocks.A).toEqual({ format: 'amrap', duration_s: 240, windows: 3, rest_s: 90, goal: '3 varv per omgång' })
    type('Omgångar', '1')
    expect(saved.blocks.A).toEqual({ format: 'amrap', duration_s: 240, goal: '3 varv per omgång' })
    pick('EMOM')
    expect(saved.blocks.A).toEqual({ format: 'emom', every_s: 60, goal: '3 varv per omgång' })
    fireEvent.click(screen.getByRole('checkbox', { name: 'En övning i taget' }))
    expect(saved.blocks.A.alternate).toBe(true)
    pick('Vanliga set')
    expect(saved.blocks).toEqual({})
  })

  it('the clock decides the rest: a format clears the rests of its rows, and back to ordinary sets they get rests to start from', () => {
    const rested = (name: string, group: string, rest_s: string) => ({ ...draft(name, group), rest_s })
    render(<Host drafts={[rested('Frontböj', 'A', '0'), { ...rested('Knäböj', 'A', '60'), set_rests: ['', '300', ''], rests_varied: true }, rested('Bänkpress', '', '90')]} />)
    const rests = () => saved.drafts.map((d) => { const p = prescriptionFromDraft(d); return [p.rest_s, ...p.sets.map((s) => s.rest_s).filter((r) => r !== undefined)] })
    pick('På tid')
    expect(rests()).toEqual([[undefined], [undefined], [90]])
    type('Vila mellan varven (s)', '45')
    pick('Vanliga set')
    expect(rests()).toEqual([[0], [45], [90]])
  })

  /** Letter, the row's rest, how many sets, and the sets' own rests when there are any. */
  const seen = () => saved.drafts.map((d) => { const p = prescriptionFromDraft(d); const own = p.sets.map((s) => s.rest_s ?? null); return [d.superset_group || null, p.rest_s ?? null, p.sets.length, ...(own.some((r) => r !== null) ? [own] : [])] })

  it('a clock that is only tried gives everything back: the rests, also those that differ, the number of sets and the letters', () => {
    const superset = () => [
      { ...draft('Frontböj', 'A'), rest_s: '30' }, { ...draft('Knäböj', 'A'), set_rests: ['60', '300', '60'], rests_varied: true }, { ...draft('Bänkpress'), rest_s: '90' },
    ]
    for (const tried of [['På tid'], ['AMRAP'], ['EMOM'], ['AMRAP', 'EMOM', 'På tid']]) {
      render(<Host drafts={superset()} />)
      const before = seen()
      tried.forEach(pick)
      expect(seen()[0], tried.join()).toEqual(['A', null, tried.at(-1) === 'AMRAP' ? 1 : 3])
      pick('Vanliga set')
      expect([seen(), saved.blocks], tried.join()).toEqual([before, {}])
      expect(saved.drafts[1].rests_varied).toBe(true)
      cleanup()
    }
    // two sets, though the draft still remembers a third
    render(<Host drafts={superset().map((d) => withSetCount(d, 2))} />)
    pick('AMRAP')
    pick('Vanliga set')
    expect(seen().map((r) => r[2])).toEqual([2, 2, 2])
  })

  it('the clock around the whole workout is taken back the same way: ordinary exercises again, each with its own rests', () => {
    render(<Host drafts={[{ ...draft('Bänkpress'), set_rests: ['180', '300', '180'], rests_varied: true }, { ...draft('Rodd'), rest_s: '120' }, { ...draft('Curl'), rest_s: '90' }]} />)
    const before = seen()
    fireEvent.click(screen.getByTestId('block-make'))
    expect(seen()).toEqual([['A', null, 3], ['A', null, 3], ['A', null, 3]])
    type('Varv', '4')
    pick('Vanliga set')
    expect(seen()).toEqual([[null, null, 4, [180, 300, 180, 180]], [null, 120, 4], [null, 90, 4]])
    expect(before[1]).toEqual([null, 120, 3])
    expect(screen.getByTestId('block-make')).toBeTruthy()
  })

  it('a letter without a clock around one exercise goes away with "Vanliga set", and its rest is left alone', () => {
    render(<Host drafts={[{ ...draft('Rodd', 'A'), rest_s: '75' }, draft('Bänkpress')]} />)
    pick('Vanliga set')
    expect([seen()[0], saved.blocks, screen.queryByTestId('block-card-A')]).toEqual([[null, 75, 3], {}, null])
    expect(screen.getByTestId('block-make')).toBeTruthy()
  })

  it('one exercise alone in a block is an ordinary exercise again without the clock', () => {
    render(<Host drafts={[draft('Rodd', 'A'), draft('Bänkpress')]} blocks={{ A: { format: 'emom', every_s: 60 } }} />)
    pick('Vanliga set')
    expect([saved.blocks, saved.drafts.map((d) => [d.superset_group, prescriptionFromDraft(d).rest_s])]).toEqual([{}, [['', 60], ['', undefined]]])
    expect(screen.queryByTestId('block-card-A')).toBeNull()
  })

  it('EMOM is not offered to a block with something done once: the server refuses it', () => {
    render(<Host drafts={[{ ...draft('Rodd', 'A'), once: 'start' }, draft('Boxhopp', 'A')]} blocks={{ A: { format: 'for_time' } }} />)
    expect(screen.queryByRole('button', { name: 'EMOM' })).toBeNull()
    expect(screen.getByRole('button', { name: 'AMRAP' })).toBeTruthy()
  })

  it('the goal keeps its translations until its words change', () => {
    render(<Host drafts={[draft('Boxhopp', 'A')]} blocks={{ A: { format: 'for_time', goal: 'under 10 min', goal_translations: { en: 'under 10 min' } } }} />)
    pick('AMRAP')
    expect(saved.blocks.A).toMatchObject({ goal: 'under 10 min', goal_translations: { en: 'under 10 min' } })
    type('Mål', '5 varv')
    expect(saved.blocks.A).toEqual({ format: 'amrap', duration_s: 720, goal: '5 varv' })
  })

  it('a length that is being typed never empties a required setting, and a letter nobody uses is not saved', () => {
    render(<Host drafts={[draft('Boxhopp', 'A')]} blocks={{ A: { format: 'amrap', duration_s: 600 } }} />)
    type('Längd (min)', '')
    expect(saved.blocks.A.duration_s).toBe(600)
    expect(blocksInUse({ A: { format: 'for_time' }, B: { format: 'for_time' } }, [draft('x', 'a')])).toEqual({ A: { format: 'for_time' } })
  })
})
