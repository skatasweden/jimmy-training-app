import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useState } from 'react'
import i18n from '../../../locales'
import type { Exercise } from '@/hooks/useExercises'
import { draftFromRow, rowFromDraft, type RowDraft } from '@/lib/prescription'
import type { Prescription, WorkoutBlocks, WorkoutRow } from '@/hooks/useWorkouts'

const library: Exercise[] = [
  { id: 'e1', org_id: null, slug: 'knaboj', name: 'Knäböj', name_en: null, translations: {}, description: null, movement_pattern: 'squat', primary_muscles: [], secondary_muscles: [], equipment: [], load_type: 'weight', video_url: null, media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '' },
  { id: 'e2', org_id: null, slug: 'rodd', name: 'Rodd', name_en: null, translations: {}, description: null, movement_pattern: 'locomotion', primary_muscles: [], secondary_muscles: [], equipment: [], load_type: 'time', video_url: null, media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '' },
] as Exercise[]
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Mitt' }, role: 'owner' }) }))
vi.mock('@/hooks/useExercises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExercises')>()
  return {
    ...mod,
    useExerciseMediaUrls: () => ({ data: undefined }),
    useExerciseImages: () => ({ data: {} }),
    useCreateExercise: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useExercises: () => ({ data: library, isLoading: false, isError: false }),
  }
})

import { WorkoutRowsBuilder } from './WorkoutRowsBuilder'

const row = (id: string, exercise_id: string, name: string, superset: string | null = null): WorkoutRow => ({
  id, position: 0, exercise_id, superset_group: superset,
  prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 80 } }], rest_s: 90 },
  exercise: { id: exercise_id, name, load_type: 'weight', movement_pattern: 'squat', deleted: false },
})

/** Harness: owns the drafts like the editor page does and exposes the latest value. */
const latest: { drafts: RowDraft[]; structural: boolean[] } = { drafts: [], structural: [] }
function Harness({ initial, blocks }: { initial: RowDraft[]; blocks?: WorkoutBlocks }) {
  const [drafts, setDrafts] = useState(initial)
  latest.drafts = drafts
  return (
    <MemoryRouter>
      <WorkoutRowsBuilder orgId="o1" drafts={drafts} blocks={blocks} onChange={(next, opts) => { latest.structural.push(!!opts?.structural); setDrafts(next) }} />
    </MemoryRouter>
  )
}

const rowNames = () => screen.getAllByTestId(/^row-open-\d+$/).map((b) => b.querySelector('span.block.font-display')?.textContent)
const openRow = (i: number) => fireEvent.click(screen.getByTestId(`row-open-${i}`))
const sheet = () => within(screen.getByTestId('row-sheet'))
/** A gallery tile in pick mode (its aria-label is the name; "Knäböj" is also a movement pill). */
const tile = (name: string) => within(screen.getByTestId('pick-sheet')).getAllByTestId('gallery-tile').find((t) => t.getAttribute('aria-label') === name)!
const done = () => fireEvent.click(sheet().getByRole('button', { name: 'Klar' }))

describe('WorkoutRowsBuilder', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); latest.structural = [] })

  it('renders rows with summaries and superset labels; no ↑/↓ in the row chrome; the sheet moves and removes', () => {
    render(<Harness initial={[row('r1', 'e1', 'Knäböj', 'A'), row('r2', 'e2', 'Rodd', 'A'), row('r3', 'e1', 'Bänkpress')].map(draftFromRow)} />)
    expect(rowNames()).toEqual(['Knäböj', 'Rodd', 'Bänkpress'])
    expect(screen.getByText('A1')).toBeTruthy()
    expect(screen.getByText('A2')).toBeTruthy()
    // in a superset the rest stands between the exercises and after the round, not on the row
    expect([0, 1, 2].map((i) => screen.getByTestId(`row-summary-${i}`).textContent)).toEqual(['2 × 5 @ 80 kg', '2 × 5 @ 80 kg', '2 × 5 @ 80 kg · vila 90 s'])
    expect([0, 1].map((i) => screen.getByTestId(`row-then-${i}`).textContent)).toEqual(['vila 90 s', 'vila 90 s efter varvet'])
    expect(within(screen.getByTestId('workout-row-0')).queryByRole('button', { name: /Flytta/ })).toBeNull()

    openRow(0)
    expect((sheet().getByRole('button', { name: /Flytta upp/ }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(sheet().getByRole('button', { name: /Flytta ner/ }))
    expect(rowNames()).toEqual(['Rodd', 'Knäböj', 'Bänkpress'])
    expect(latest.structural.at(-1)).toBe(true)
    // the sheet follows its row: now second, both directions possible
    expect((sheet().getByRole('button', { name: /Flytta upp/ }) as HTMLButtonElement).disabled).toBe(false)
    done()
    expect(screen.queryByTestId('row-sheet')).toBeNull()
    // superset labels follow the new order
    expect(within(screen.getByTestId('workout-row-0')).getByText('A1')).toBeTruthy()
    expect(within(screen.getByTestId('workout-row-1')).getByText('A2')).toBeTruthy()

    openRow(2)
    expect((sheet().getByRole('button', { name: /Flytta ner/ }) as HTMLButtonElement).disabled).toBe(true)
    // an ordinary exercise steps over the whole superset
    fireEvent.click(sheet().getByRole('button', { name: /Flytta upp/ }))
    expect(rowNames()).toEqual(['Bänkpress', 'Rodd', 'Knäböj'])
    fireEvent.click(sheet().getByRole('button', { name: 'Ta bort raden' }))
    expect(screen.queryByTestId('row-sheet')).toBeNull()
    expect(rowNames()).toEqual(['Rodd', 'Knäböj'])
    // ids preserved through reorder → the save payload keeps them, positions come from order
    expect(latest.drafts.map(rowFromDraft).map((r) => r.id)).toEqual(['r2', 'r1'])
  })

  it('adds several rows from the gallery in the order tapped, with starter values, without opening an editor', () => {
    render(<Harness initial={[]} />)
    expect(screen.getByText('Inga övningar i passet än. Välj dem bland bilderna.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Välj övningar' }))
    const pick = within(screen.getByTestId('pick-sheet'))
    expect((screen.getByTestId('pick-add') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(tile('Rodd'))
    fireEvent.click(tile('Knäböj'))
    expect(pick.getAllByTestId('tile-order').map((o) => o.textContent)).toEqual(['2', '1']) // grid order Knäböj, Rodd; tapped Rodd first
    expect(screen.getByTestId('pick-add').textContent).toBe('Lägg till 2 övningar')
    fireEvent.click(screen.getByTestId('pick-add'))
    expect(screen.queryByTestId('pick-sheet')).toBeNull()
    expect(screen.queryByTestId('row-sheet')).toBeNull()
    expect(rowNames()).toEqual(['Rodd', 'Knäböj'])
    expect(latest.structural.at(-1)).toBe(true)
    const [rodd, knaboj] = latest.drafts.map(rowFromDraft)
    expect(rodd).toEqual({ exercise_id: 'e2', superset_group: null, prescription: { sets: [1, 2, 3].map(() => ({ time_s: 30, load: { kind: 'free' } })), rest_s: 60 } })
    expect(knaboj.prescription.sets.map((s) => s.reps)).toEqual([10, 10, 10])
    expect(knaboj.prescription.rest_s).toBe(60)
    expect(latest.drafts[0].id).toBeUndefined()

    // "Lägg till övning" (the section action) opens the gallery again
    fireEvent.click(screen.getByTestId('rows-add'))
    expect(screen.getByTestId('pick-sheet')).toBeTruthy()
    fireEvent.click(tile('Rodd'))
    fireEvent.click(screen.getByTestId('pick-add'))
    expect(rowNames()).toEqual(['Rodd', 'Knäböj', 'Rodd'])

    // the row's sheet edits it: summary + payload follow
    openRow(0)
    expect(sheet().getByRole('button', { name: 'Tid (s)' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.change(sheet().getByLabelText('Tid (s)'), { target: { value: '120' } })
    done()
    expect(screen.getByTestId('row-summary-0').textContent).toBe('3 × 2 min · vila 60 s')
  })

  /* ---------- supersets and rests (spec 2026-12-23 §B) ---------- */

  const payload = () => latest.drafts.map(rowFromDraft)
  const rests = () => payload().map((r) => [r.superset_group, r.prescription.rest_s, ...r.prescription.sets.map((x) => x.rest_s)])
  const joinButton = (i: number) => screen.getByTestId(`row-join-${i}`)
  const type = (label: string, value: string) => fireEvent.change(sheet().getByLabelText(label), { target: { value } })
  const choose = (name: string) => fireEvent.click(sheet().getByRole('button', { name }))
  const valueOf = (label: string) => (sheet().getByLabelText(label) as HTMLInputElement).value
  const plan = (id: string, name: string, prescription: Prescription, superset: string | null = null) => draftFromRow({ ...row(id, 'e1', name, superset), prescription })
  const fives = (rest_s?: number, own: Array<number | undefined> = [undefined, undefined, undefined]): Prescription => ({ sets: own.map((r) => ({ reps: 5, load: { kind: 'kg', value: 80 }, ...(r === undefined ? {} : { rest_s: r }) })), ...(rest_s === undefined ? {} : { rest_s }) })

  it('one button between two exercises makes them a superset and takes it apart: no letter is typed', () => {
    render(<Harness initial={[plan('r1', 'Frontböj', fives(60)), plan('r2', 'Knäböj', fives(120)), plan('r3', 'Rodd', fives(60))]} />)
    expect(screen.queryByLabelText('Superset')).toBeNull()
    expect([0, 1].map((i) => joinButton(i).textContent)).toEqual(['Kör ihop med nästa övning', 'Kör ihop med nästa övning'])
    expect(screen.queryByTestId('row-join-2')).toBeNull() // nothing after the last one

    fireEvent.click(joinButton(0))
    expect(latest.structural.at(-1)).toBe(true)
    expect(rests()).toEqual([['A', 0, undefined, undefined, undefined], ['A', 120, undefined, undefined, undefined], [null, 60, undefined, undefined, undefined]])
    expect([screen.getByText('A1'), screen.getByText('A2')]).toHaveLength(2)
    expect([0, 1].map((i) => screen.getByTestId(`row-then-${i}`).textContent)).toEqual(['direkt till', 'vila 120 s efter varvet'])
    expect([0, 1].map((i) => joinButton(i).textContent)).toEqual(['Dela upp', 'Kör ihop med nästa övning'])

    fireEvent.click(joinButton(0))
    expect(rests().map((r) => r.slice(0, 2))).toEqual([[null, 120], [null, 120], [null, 60]])
    expect(screen.queryByText('A1')).toBeNull()
  })

  it('a superset with another exercise written in between is listed the way it is played', () => {
    render(<Harness initial={[plan('r1', 'Frontböj', fives(0), 'A'), plan('r2', 'Rodd', fives(60)), plan('r3', 'Knäböj', fives(120), 'A')]} />)
    expect(rowNames()).toEqual(['Frontböj', 'Knäböj', 'Rodd'])
    expect([0, 1].map((i) => joinButton(i).textContent)).toEqual(['Dela upp', 'Kör ihop med nästa övning'])
  })

  it('the rests of a superset are changed where they are: before the next exercise, and after the round — one value or one per round', () => {
    render(<Harness initial={[plan('r1', 'Frontböj', fives(0), 'A'), plan('r2', 'Knäböj', fives(60), 'A'), plan('r3', 'Rodd', fives(60))]} />)
    openRow(0)
    expect(valueOf('Vila före nästa övning (s)')).toBe('0')
    type('Vila före nästa övning (s)', '30')
    done()
    openRow(1)
    expect(valueOf('Vila efter varvet (s)')).toBe('60')
    choose('Olika vila per varv')
    expect(['Varv 1', 'Varv 2', 'Varv 3'].map(valueOf)).toEqual(['60', '60', '60'])
    type('Varv 2', '300')
    expect(sheet().getByText('Den sista vilan är före nästa övning.')).toBeTruthy()
    done()
    expect(rests().slice(0, 2)).toEqual([['A', 30, undefined, undefined, undefined], ['A', 60, undefined, 300, undefined]])
    expect([0, 1].map((i) => screen.getByTestId(`row-then-${i}`).textContent)).toEqual(['vila 30 s', 'vila 60/300/60 s efter varvet'])
  })

  it('a set can rest longer than the others: the field shows what is played, an emptied one goes back to it, and one value for all clears them', () => {
    render(<Harness initial={[plan('r1', 'Knäböj', fives(120)), plan('r2', 'Rodd', fives(60))]} />)
    openRow(0)
    expect(sheet().queryByLabelText('Set 2')).toBeNull()
    choose('Olika vila per set')
    type('Set 2', '300')
    expect(rests()[0]).toEqual([null, 120, undefined, 300, undefined])
    type('Set 2', '')
    expect(valueOf('Set 2')).toBe('') // while typing
    fireEvent.blur(sheet().getByLabelText('Set 2'))
    expect(valueOf('Set 2')).toBe('120')
    type('Set 1', '180')
    choose('Samma vila')
    expect(valueOf('Vila (s)')).toBe('180')
    expect(rests()[0]).toEqual([null, 180, undefined, undefined, undefined])
  })

  it('rests written set by set through the API are shown and stay through another change; the last set of the workout has none', () => {
    render(<Harness initial={[plan('r1', 'Knäböj', fives(undefined, [60, 300, 90]))]} />)
    expect(screen.getByTestId('row-summary-0').textContent).toBe('3 × 5 @ 80 kg · vila 60/300 s')
    openRow(0)
    expect([valueOf('Set 1'), valueOf('Set 2'), sheet().queryByLabelText('Set 3')]).toEqual(['60', '300', null])
    type('Antal set', '4')
    type('kg', '85')
    expect(rests()[0]).toEqual([null, undefined, 60, 300, 90, 90])
    expect(payload()[0].prescription.sets.map((x) => x.load.value)).toEqual([85, 85, 85, 85])
  })

  it('one more set after a last one without a rest: the old last set rests as the one before it, and so does the new one', () => {
    const open3 = (list: RowDraft[], i: number, count = '4') => { const v = render(<Harness initial={list} />); openRow(i); type('Antal set', ''); type('Antal set', count); const r = rests()[i]; v.unmount(); return r }
    expect(open3([plan('r1', 'Knäböj', fives(undefined, [180, 300, undefined])), plan('r2', 'Rodd', fives(60))], 0)).toEqual([null, undefined, 180, 300, 300, 300])
    // after the round
    expect(open3([plan('r1', 'Frontböj', fives(0), 'A'), plan('r2', 'Knäböj', fives(undefined, [60, 300, undefined]), 'A')], 1)).toEqual(['A', undefined, 60, 300, 300, 300])
    // between two exercises an empty rest means straight on, and round 3 keeps it
    expect(open3([plan('r1', 'Frontböj', fives(undefined, [30, 30, undefined]), 'A'), plan('r2', 'Knäböj', fives(60), 'A')], 0)).toEqual(['A', undefined, 30, 30, undefined, undefined])
    // the row's own rest already fills it, and fewer sets change nothing
    expect(open3([plan('r1', 'Knäböj', fives(90, [180, 300, undefined])), plan('r2', 'Rodd', fives(60))], 0)).toEqual([null, 90, 180, 300, undefined, undefined])
    expect(open3([plan('r1', 'Knäböj', fives(undefined, [180, 300, undefined])), plan('r2', 'Rodd', fives(60))], 0, '3')).toEqual([null, undefined, 180, 300, undefined])
  })

  it('"the last rest is before the next exercise" is only said where it is true: not in a superset whose last exercise has fewer sets than the others', () => {
    const own = fives(undefined, [60, 120, 300])
    const says = (list: RowDraft[], i: number) => { const v = render(<Harness initial={list} />); openRow(i); const r = !!sheet().queryByText('Den sista vilan är före nästa övning.'); v.unmount(); return r }
    const superset = (first: number) => [plan('r1', 'Bänkpress', fives(0, Array.from({ length: first }, () => undefined)), 'A'), plan('r2', 'Pullup', own, 'A')]
    const after = plan('r3', 'Rodd', fives(60))
    expect([says([...superset(5), after], 1), says(superset(5), 1)]).toEqual([false, false])
    expect([says([...superset(3), after], 1), says(superset(3), 1), says([...superset(2), after], 1)]).toEqual([true, false, true])
    expect(says([plan('r1', 'Pullup', own), after], 0)).toBe(true)
  })

  it('what cannot be changed here does not promise a rest that can, in any language', async () => {
    const pair: Prescription = { sets: [1, 2, 3].map(() => ({ reps: 9, load: { kind: 'kg', value: 42.5 }, women: { kg: 30 } })) }
    render(<Harness blocks={{ A: { format: 'for_time' } }} initial={[plan('r1', 'Thruster', pair, 'A'), plan('r2', 'Rodd', fives(), 'A')]} />)
    openRow(0)
    for (const [lng, rest] of [['sv', /vila/gi], ['en', /\brest\b/gi], ['fi', /levo/gi]] as const) {
      await act(async () => { await i18n.changeLanguage(lng) })
      // once: "Klockan styr vilan här."
      expect(screen.getByTestId('prescription-r1').textContent!.match(rest), lng).toHaveLength(1)
    }
  })

  it('in a block with a clock there is no rest to set: the clock decides', () => {
    render(<Harness blocks={{ A: { format: 'amrap', duration_s: 600 } }} initial={[plan('r1', 'Knäböj', fives(), 'A'), plan('r2', 'Rodd', fives(), 'A')]} />)
    expect([screen.queryByTestId('row-then-0'), joinButton(0).textContent]).toEqual([null, 'Dela upp'])
    openRow(0)
    expect(sheet().getByText('Klockan styr vilan här.')).toBeTruthy()
    expect([sheet().queryByLabelText('Vila (s)'), sheet().queryByRole('button', { name: 'Olika vila per set' })]).toEqual([null, null])
  })

  it('an exercise can have a clock of its own among others: it gets a letter nobody else has', () => {
    render(<Harness initial={[plan('r1', 'Knäböj', fives(0), 'A'), plan('r2', 'Bänkpress', fives(60), 'A'), plan('r3', 'Rodd', fives(60))]} />)
    openRow(2)
    choose('Lägg en klocka runt övningen')
    expect(screen.queryByTestId('row-sheet')).toBeNull()
    expect(rests().map((r) => r.slice(0, 2))).toEqual([['A', 0], ['A', 60], ['B', 60]])
    openRow(0)
    expect(sheet().queryByRole('button', { name: 'Lägg en klocka runt övningen' })).toBeNull()
  })

  it('another kind of load does not keep the old number, and an RPE becomes the load', () => {
    render(<Harness initial={[plan('r1', 'Knäböj', { sets: [{ reps: 5, load: { kind: 'kg', value: 80 }, rpe: 8 }] }), plan('r2', 'Rodd', fives(60))]} />)
    openRow(0)
    choose('% av RM')
    expect(valueOf('% av RM')).toBe('')
    expect(payload()[0].prescription.sets[0].load).toEqual({ kind: 'percent_rm', rm_reps: 1 })
    choose('RPE')
    expect(payload()[0].prescription.sets).toEqual([{ reps: 5, load: { kind: 'rpe', value: 8 } }])
  })

  it('a value the server refuses is said at its own field, in the set it is in', () => {
    render(<Harness initial={[{ ...plan('r1', 'Knäböj', fives(60)), uniform: false }, plan('r2', 'Rodd', fives(60))]} />)
    openRow(0)
    const invalid = () => [...screen.getByTestId('row-sheet').querySelectorAll('[aria-invalid="true"]')].map((e) => e.id.replace('row-r1-', ''))
    const says = () => sheet().queryAllByRole('alert').map((e) => e.textContent)
    expect([invalid(), says()]).toEqual([[], []])
    fireEvent.change(sheet().getAllByLabelText('RPE')[1], { target: { value: '80' } })
    expect([invalid(), says()]).toEqual([['rpe1'], [i18n.t('workouts:errors.rpeInvalid')]])
    fireEvent.change(sheet().getAllByLabelText('RPE')[1], { target: { value: '8' } })
    type('Vila (s)', '2400')
    expect([invalid(), says()]).toEqual([['rest'], [i18n.t('workouts:errors.restInvalid')]])
    type('Vila (s)', '1800')
    fireEvent.change(sheet().getByLabelText(/^Tempo/), { target: { value: 'långsamt' } })
    expect([invalid(), says()]).toEqual([['tempo'], [i18n.t('workouts:errors.tempoInvalid')]])
  })

  it('drill-down: with exerciseHref the row sheet links to the exercise; removing flags opts.structural', () => {
    const onChange = vi.fn()
    render(
      <MemoryRouter>
        <WorkoutRowsBuilder
          orgId="o1"
          drafts={[row('r1', 'e1', 'Knäböj')].map(draftFromRow)}
          onChange={onChange}
          exerciseHref={(id) => `/o/o1/train/build/exercises/${id}`}
          linkState={{ from: { label: 'Benpass A', to: '/train/build/workouts/w1' } }}
        />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('link')).toBeNull()
    openRow(0)
    expect(sheet().getByRole('link', { name: 'Visa övningen' }).getAttribute('href')).toBe('/o/o1/train/build/exercises/e1')
    fireEvent.click(sheet().getByRole('button', { name: 'Ta bort raden' }))
    expect(onChange).toHaveBeenCalledWith([], { structural: true })
  })

  it('a zone is five named pills: choosing "Zon" starts on Lätt, each set picks its level, and the payload carries the zone number', () => {
    const run: WorkoutRow = { id: 'r9', position: 0, exercise_id: 'e2', superset_group: null, prescription: { sets: [{ time_s: 300, load: { kind: 'free' } }, { time_s: 30, load: { kind: 'free' } }], rest_s: 0 }, exercise: { id: 'e2', name: 'Rodd', load_type: 'time', movement_pattern: 'locomotion', deleted: false } }
    render(<Harness initial={[draftFromRow(run)]} />)
    openRow(0)
    const load = within(sheet().getByRole('group', { name: 'Belastning' }))
    for (const name of ['Zon', 'Watt', '% av FTP']) expect(load.getByRole('button', { name })).toBeTruthy()
    fireEvent.click(load.getByRole('button', { name: 'Zon' }))
    expect(load.getByRole('button', { name: 'Zon' }).getAttribute('aria-pressed')).toBe('true')
    // one line per set (the two sets differ), each with the five levels; nothing typed
    const first = within(screen.getByTestId('zone-0'))
    expect(first.getAllByRole('button').map((b) => b.textContent)).toEqual(['Mycket lätt', 'Lätt', 'Måttligt', 'Hårt', 'Max'])
    expect(first.getByRole('button', { name: 'Lätt' }).getAttribute('aria-pressed')).toBe('true')
    expect(rowFromDraft(latest.drafts[0]).prescription.sets.map((s) => s.load)).toEqual([{ kind: 'zone', value: 2 }, { kind: 'zone', value: 2 }])
    fireEvent.click(within(screen.getByTestId('zone-1')).getByRole('button', { name: 'Hårt' }))
    expect(rowFromDraft(latest.drafts[0]).prescription.sets).toEqual([{ time_s: 300, load: { kind: 'zone', value: 2 } }, { time_s: 30, load: { kind: 'zone', value: 4 } }])
    // a zone already says how hard: no RPE / RIR boxes on its lines
    expect([screen.queryByLabelText('RPE'), screen.queryByLabelText('RIR')]).toEqual([null, null])
    // a level cannot be un-picked: a zone always has one
    fireEvent.click(within(screen.getByTestId('zone-1')).getByRole('button', { name: 'Hårt' }))
    expect(rowFromDraft(latest.drafts[0]).prescription.sets[1].load).toEqual({ kind: 'zone', value: 4 })
    done()
    expect(screen.getByTestId('row-summary-0').textContent).toBe('5 min/30 s @ Lätt/Hårt · utan vila')
  })

  it('a zone row that carries an RPE (written through the API) keeps its RPE box — nothing is hidden while it holds a value', () => {
    const run: WorkoutRow = { id: 'r7', position: 0, exercise_id: 'e2', superset_group: null, prescription: { sets: [{ time_s: 300, load: { kind: 'zone', value: 4 }, rpe: 8 }] }, exercise: { id: 'e2', name: 'Rodd', load_type: 'time', movement_pattern: 'locomotion', deleted: false } }
    render(<Harness initial={[draftFromRow(run)]} />)
    openRow(0)
    expect((sheet().getByLabelText('RPE') as HTMLInputElement).value).toBe('8')
    expect(sheet().queryByLabelText('RIR')).toBeNull()
    expect(rowFromDraft(latest.drafts[0]).prescription.sets[0]).toEqual({ time_s: 300, load: { kind: 'zone', value: 4 }, rpe: 8 })
  })

  it('watts and % of FTP are typed like kilos', () => {
    const bike: WorkoutRow = { id: 'r8', position: 0, exercise_id: 'e2', superset_group: null, prescription: { sets: [{ time_s: 1200, load: { kind: 'percent_ftp', value: 90 } }] }, exercise: { id: 'e2', name: 'Rodd', load_type: 'time', movement_pattern: 'locomotion', deleted: false } }
    render(<Harness initial={[draftFromRow(bike)]} />)
    expect(screen.getByTestId('row-summary-0').textContent).toBe('1 × 20 min @ 90 % av FTP')
    openRow(0)
    fireEvent.change(sheet().getByLabelText('% av FTP'), { target: { value: '95' } })
    expect(rowFromDraft(latest.drafts[0]).prescription.sets[0].load).toEqual({ kind: 'percent_ftp', value: 95 })
    fireEvent.click(sheet().getByRole('button', { name: 'Watt' }))
    fireEvent.change(sheet().getByLabelText('Watt'), { target: { value: '210' } })
    expect(rowFromDraft(latest.drafts[0]).prescription.sets[0].load).toEqual({ kind: 'watts', value: 210 })
    expect(screen.queryByTestId('zone-0')).toBeNull()
  })

  it('a row with sets of different kinds (written through the API) has no editor and survives edits to the other rows untouched', () => {
    const mixed: WorkoutRow = {
      id: 'r5', position: 1, exercise_id: 'e2', superset_group: null,
      prescription: { sets: [{ time_s: 1200, load: { kind: 'percent_max_hr', value: 75 } }, { time_s: 45, load: { kind: 'zone', value: 5 } }, { distance_m: 400, load: { kind: 'zone', value: 4 } }] },
      exercise: { id: 'e2', name: 'Rodd', load_type: 'time', movement_pattern: 'locomotion', deleted: false },
    }
    render(<Harness initial={[row('r1', 'e1', 'Knäböj'), mixed].map(draftFromRow)} />)
    // the real summary, not the first set's kinds stretched over the others
    expect(screen.getByTestId('row-summary-1').textContent).toBe('20 min/45 s/400 m @ 75 % av maxpuls/Max/Hårt')

    // editing the other row leaves it exactly as stored
    openRow(0)
    fireEvent.change(sheet().getByLabelText('Vila (s)'), { target: { value: '120' } })
    const payload = latest.drafts.map(rowFromDraft)
    expect(payload[0].prescription.rest_s).toBe(120)
    expect(payload[1].prescription).toBe(mixed.prescription)
    done()

    // opened: the sets as stored, no inputs for them — its rest is changed like any other's — and one way out
    openRow(1)
    fireEvent.change(sheet().getByLabelText('Vila (s)'), { target: { value: '45' } })
    expect(latest.drafts.map(rowFromDraft)[1].prescription).toEqual({ ...mixed.prescription, rest_s: 45 })
    fireEvent.change(sheet().getByLabelText('Vila (s)'), { target: { value: '' } })
    expect(within(screen.getByTestId('stored-sets-r5')).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Set 120 min @ 75 % av maxpuls', 'Set 245 s @ Max', 'Set 3400 m @ Hårt'])
    expect(sheet().queryByLabelText('Antal set')).toBeNull()
    expect(screen.queryByTestId('zone-0')).toBeNull()
    expect(latest.drafts.map(rowFromDraft)[1].prescription).toEqual(mixed.prescription)

    fireEvent.click(sheet().getByRole('button', { name: 'Gör om raden från första setet' }))
    expect(sheet().getByLabelText('Antal set')).toBeTruthy()
    expect(latest.drafts.map(rowFromDraft)[1].prescription.sets).toEqual([1, 2, 3].map(() => ({ time_s: 1200, load: { kind: 'percent_max_hr', value: 75 } })))
  })

  it('"Variera per set" exposes one line per set and the payload carries per-set values', () => {
    render(<Harness initial={[draftFromRow(row('r1', 'e1', 'Knäböj'))]} />)
    openRow(0)
    fireEvent.click(sheet().getByRole('button', { name: 'Variera per set' }))
    expect(sheet().getByText('Set 1')).toBeTruthy()
    expect(sheet().getByText('Set 2')).toBeTruthy()
    const inputs = sheet().getAllByLabelText('kg')
    expect(inputs).toHaveLength(2)
    fireEvent.change(inputs[1], { target: { value: '85' } })
    expect(rowFromDraft(latest.drafts[0]).prescription.sets.map((s) => s.load.value)).toEqual([80, 85])
  })
})
