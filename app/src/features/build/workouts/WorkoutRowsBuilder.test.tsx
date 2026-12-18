import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useState } from 'react'
import i18n from '../../../locales'
import type { Exercise } from '@/hooks/useExercises'
import { draftFromRow, rowFromDraft, type RowDraft } from '@/lib/prescription'
import type { WorkoutRow } from '@/hooks/useWorkouts'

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
function Harness({ initial }: { initial: RowDraft[] }) {
  const [drafts, setDrafts] = useState(initial)
  latest.drafts = drafts
  return (
    <MemoryRouter>
      <WorkoutRowsBuilder orgId="o1" drafts={drafts} onChange={(next, opts) => { latest.structural.push(!!opts?.structural); setDrafts(next) }} />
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
    expect(screen.getByTestId('row-summary-0').textContent).toBe('2 × 5 @ 80 kg · vila 90 s')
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
    fireEvent.click(sheet().getByRole('button', { name: /Flytta upp/ }))
    expect(rowNames()).toEqual(['Rodd', 'Bänkpress', 'Knäböj'])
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

    // the row's sheet edits it: target, superset → summary + payload follow
    openRow(0)
    expect(sheet().getByRole('button', { name: 'Tid (s)' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.change(sheet().getByLabelText('Tid (s)'), { target: { value: '120' } })
    fireEvent.change(sheet().getByLabelText('Superset'), { target: { value: 'a' } })
    done()
    expect(screen.getByTestId('row-summary-0').textContent).toBe('3 × 2 min · vila 60 s')
    expect(screen.getByText('A1')).toBeTruthy()
    expect(rowFromDraft(latest.drafts[0]).superset_group).toBe('A')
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

    // opened: the sets as stored, no inputs for them, and one way out
    openRow(1)
    expect(within(screen.getByTestId('stored-sets-r5')).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Set 120 min @ 75 % av maxpuls', 'Set 245 s @ Max', 'Set 3400 m @ Hårt'])
    expect(sheet().queryByLabelText('Antal set')).toBeNull()
    expect(screen.queryByTestId('zone-0')).toBeNull()
    expect(latest.drafts.map(rowFromDraft)[1].prescription).toBe(mixed.prescription)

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
  it('per-set rests written through the API survive an edit in the row sheet (spec 2026-12-18 §9)', () => {
    const intervals: WorkoutRow = {
      id: 'r6', position: 0, exercise_id: 'e1', superset_group: null,
      prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 }, rest_s: 120 }, { reps: 5, load: { kind: 'kg', value: 80 }, rest_s: 120 }, { reps: 5, load: { kind: 'kg', value: 80 }, rest_s: 180 }], rest_s: 90 },
      exercise: { id: 'e1', name: 'Knäböj', load_type: 'weight', movement_pattern: 'squat', deleted: false },
    }
    render(<Harness initial={[draftFromRow(intervals)]} />)
    openRow(0)
    expect(sheet().getAllByLabelText('Vila efter').map((i) => (i as HTMLInputElement).value)).toEqual(['120', '120', '180'])
    fireEvent.change(sheet().getAllByLabelText('Reps')[0], { target: { value: '6' } })
    const p = rowFromDraft(latest.drafts[0]).prescription
    expect(p.sets.map((s) => s.reps)).toEqual([6, 5, 5])
    expect(p.sets.map((s) => s.rest_s)).toEqual([120, 120, 180])
    expect(p.rest_s).toBe(90)
  })

  it('at 60 rows "Lägg till" is off with the reason; the gallery never adds past 60', () => {
    const rows = Array.from({ length: 60 }, (_, i) => draftFromRow(row(`r${i}`, 'e1', 'Knäböj')))
    render(<Harness initial={rows} />)
    const add = screen.getByTestId('rows-add') as HTMLButtonElement
    expect(add.disabled).toBe(true)
    expect(screen.getByText('Ett pass får ha högst 60 övningar.')).toBeTruthy()
  })

  it('the gallery cannot choose more exercises than the workout has room for', () => {
    const rows = Array.from({ length: 59 }, (_, i) => draftFromRow(row(`r${i}`, 'e1', 'Knäböj')))
    render(<Harness initial={rows} />)
    fireEvent.click(screen.getByTestId('rows-add'))
    fireEvent.click(tile('Knäböj'))
    fireEvent.click(tile('Rodd'))
    const pick = screen.getByTestId('pick-add') as HTMLButtonElement
    expect(pick.disabled).toBe(true)
    expect(within(screen.getByTestId('pick-sheet').parentElement!).getByText('Ett pass får ha högst 60 övningar.')).toBeTruthy()
  })
})
