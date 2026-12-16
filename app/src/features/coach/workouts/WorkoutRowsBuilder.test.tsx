import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useState } from 'react'
import i18n from '../../../locales'
import type { Exercise } from '@/hooks/useExercises'
import { draftFromRow, rowFromDraft, type RowDraft } from '@/lib/prescription'
import type { WorkoutRow } from '@/hooks/useWorkouts'

const library: Exercise[] = [
  { id: 'e1', org_id: 'o1', slug: 'knaboj', name: 'Knäböj', name_en: null, translations: {}, description: null, movement_pattern: 'squat', primary_muscles: [], secondary_muscles: [], equipment: [], load_type: 'weight', video_url: null, media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '' },
  { id: 'e2', org_id: 'o1', slug: 'rodd', name: 'Rodd', name_en: null, translations: {}, description: null, movement_pattern: 'locomotion', primary_muscles: [], secondary_muscles: [], equipment: [], load_type: 'time', video_url: null, media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '' },
]
vi.mock('@/hooks/useExercises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExercises')>()
  return { ...mod, useExerciseMediaUrls: () => ({ data: undefined }), useExercises: () => ({ data: library, isLoading: false, isError: false }) }
})

import { WorkoutRowsBuilder } from './WorkoutRowsBuilder'

const row = (id: string, exercise_id: string, name: string, superset: string | null = null): WorkoutRow => ({
  id, position: 0, exercise_id, superset_group: superset,
  prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 80 } }], rest_s: 90 },
  exercise: { id: exercise_id, name, load_type: 'weight', movement_pattern: 'squat', deleted: false },
})

/** Harness: owns the drafts like the editor page does and exposes the latest value. */
const latest: { drafts: RowDraft[] } = { drafts: [] }
function Harness({ initial }: { initial: RowDraft[] }) {
  const [drafts, setDrafts] = useState(initial)
  latest.drafts = drafts
  return <WorkoutRowsBuilder orgId="o1" drafts={drafts} onChange={setDrafts} />
}

const rowNames = () => screen.getAllByTestId(/^workout-row-\d+$/).map((li) => li.querySelector('.font-display')?.textContent)

describe('WorkoutRowsBuilder (slice 4)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })

  it('renders rows with summaries and superset labels; ↑/↓ reorder; × removes', () => {
    render(<Harness initial={[row('r1', 'e1', 'Knäböj', 'A'), row('r2', 'e2', 'Rodd', 'A'), row('r3', 'e1', 'Bänkpress')].map(draftFromRow)} />)
    expect(rowNames()).toEqual(['Knäböj', 'Rodd', 'Bänkpress'])
    expect(screen.getByText('A1')).toBeTruthy()
    expect(screen.getByText('A2')).toBeTruthy()
    expect(screen.getByTestId('row-summary-0').textContent).toBe('2 × 5 @ 80 kg · vila 90 s')

    const first = screen.getByTestId('workout-row-0')
    expect((within(first).getByRole('button', { name: 'Flytta upp' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(first).getByRole('button', { name: 'Flytta ner' }))
    expect(rowNames()).toEqual(['Rodd', 'Knäböj', 'Bänkpress'])
    // superset labels follow the new order
    expect(within(screen.getByTestId('workout-row-0')).getByText('A1')).toBeTruthy()
    expect(within(screen.getByTestId('workout-row-1')).getByText('A2')).toBeTruthy()

    fireEvent.click(within(screen.getByTestId('workout-row-2')).getByRole('button', { name: 'Flytta upp' }))
    expect(rowNames()).toEqual(['Rodd', 'Bänkpress', 'Knäböj'])
    fireEvent.click(within(screen.getByTestId('workout-row-1')).getByRole('button', { name: 'Ta bort raden' }))
    expect(rowNames()).toEqual(['Rodd', 'Knäböj'])
    // ids preserved through reorder → the save payload keeps them, positions come from order
    expect(latest.drafts.map(rowFromDraft).map((r) => r.id)).toEqual(['r2', 'r1'])
  })

  it('adds a row from the picker with defaults from the exercise load type and opens its editor', () => {
    render(<Harness initial={[]} />)
    expect(screen.getByText('Inga övningar ännu. Lägg till den första från biblioteket.')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Lägg till övning' })[0])
    fireEvent.change(screen.getByPlaceholderText('Sök i biblioteket …'), { target: { value: 'rodd' } })
    fireEvent.click(screen.getByRole('button', { name: /Rodd/ }))
    expect(rowNames()).toEqual(['Rodd'])
    const d = latest.drafts[0]
    expect(d.target_kind).toBe('time_s')
    expect(d.load_kind).toBe('free')
    expect(d.id).toBeUndefined()
    // the editor is open: set count field + target segmented visible
    expect(screen.getByLabelText('Antal set')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Tid (s)' }).getAttribute('aria-pressed')).toBe('true')
    // type a target and a superset, collapse → summary reflects it
    fireEvent.change(screen.getByLabelText('Tid (s)'), { target: { value: '120' } })
    fireEvent.change(screen.getByLabelText('Superset'), { target: { value: 'a' } })
    fireEvent.click(screen.getByRole('button', { name: 'Klar' }))
    expect(screen.getByTestId('row-summary-0').textContent).toBe('3 × 2 min')
    expect(screen.getByText('A1')).toBeTruthy()
    const payload = rowFromDraft(latest.drafts[0])
    expect(payload).toEqual({ exercise_id: 'e2', superset_group: 'A', prescription: { sets: [{ time_s: 120, load: { kind: 'free' } }, { time_s: 120, load: { kind: 'free' } }, { time_s: 120, load: { kind: 'free' } }] } })
  })

  it('drill-down: with exerciseHref the exercise name is a link carrying the from-state; structural changes flag opts.structural', () => {
    const onChange = vi.fn()
    render(
      <MemoryRouter>
        <WorkoutRowsBuilder
          orgId="o1"
          drafts={[row('r1', 'e1', 'Knäböj')].map(draftFromRow)}
          onChange={onChange}
          exerciseHref={(id) => `/o/o1/coach/exercises/${id}`}
          linkState={{ from: { label: 'Benpass A', to: '/coach/workouts/w1' } }}
        />
      </MemoryRouter>,
    )
    const link = screen.getByRole('link', { name: 'Knäböj' })
    expect(link.getAttribute('href')).toBe('/o/o1/coach/exercises/e1')
    fireEvent.click(within(screen.getByTestId('workout-row-0')).getByRole('button', { name: 'Ta bort raden' }))
    expect(onChange).toHaveBeenCalledWith([], { structural: true })
  })

  it('a zone is five named chips: choosing "Zon" starts on Lätt, each set picks its level, and the payload carries the zone number', () => {
    const run: WorkoutRow = { id: 'r9', position: 0, exercise_id: 'e2', superset_group: null, prescription: { sets: [{ time_s: 300, load: { kind: 'free' } }, { time_s: 30, load: { kind: 'free' } }], rest_s: 0 }, exercise: { id: 'e2', name: 'Rodd', load_type: 'time', movement_pattern: 'locomotion', deleted: false } }
    render(<Harness initial={[draftFromRow(run)]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Redigera' }))
    expect(screen.getAllByRole('button', { name: /^(Zon|Watt|% av FTP)$/ }).map((b) => b.textContent)).toEqual(['Zon', 'Watt', '% av FTP'])
    fireEvent.click(screen.getByRole('button', { name: 'Zon' }))
    // one line per set (the two sets differ), each with the five levels; nothing typed
    const first = within(screen.getByTestId('zone-0'))
    expect(first.getAllByRole('button').map((b) => b.textContent)).toEqual(['Mycket lätt', 'Lätt', 'Måttligt', 'Hårt', 'Max'])
    expect(first.getByRole('button', { name: 'Lätt' }).getAttribute('aria-pressed')).toBe('true')
    expect(rowFromDraft(latest.drafts[0]).prescription.sets.map((s) => s.load)).toEqual([{ kind: 'zone', value: 2 }, { kind: 'zone', value: 2 }])
    fireEvent.click(within(screen.getByTestId('zone-1')).getByRole('button', { name: 'Hårt' }))
    expect(rowFromDraft(latest.drafts[0]).prescription.sets).toEqual([{ time_s: 300, load: { kind: 'zone', value: 2 } }, { time_s: 30, load: { kind: 'zone', value: 4 } }])
    // a zone already says how hard: no RPE / RIR boxes on its lines (they stay when a set carries one)
    expect([screen.queryByLabelText('RPE'), screen.queryByLabelText('RIR')]).toEqual([null, null])
    // a level cannot be un-picked: a zone always has one
    fireEvent.click(within(screen.getByTestId('zone-1')).getByRole('button', { name: 'Hårt' }))
    expect(rowFromDraft(latest.drafts[0]).prescription.sets[1].load).toEqual({ kind: 'zone', value: 4 })
    fireEvent.click(screen.getByRole('button', { name: 'Klar' }))
    expect(screen.getByTestId('row-summary-0').textContent).toBe('5 min/30 s @ Lätt/Hårt · utan vila')
  })

  it('a zone row that carries an RPE (written through the API) keeps its RPE box — nothing is hidden while it holds a value', () => {
    const run: WorkoutRow = { id: 'r7', position: 0, exercise_id: 'e2', superset_group: null, prescription: { sets: [{ time_s: 300, load: { kind: 'zone', value: 4 }, rpe: 8 }] }, exercise: { id: 'e2', name: 'Rodd', load_type: 'time', movement_pattern: 'locomotion', deleted: false } }
    render(<Harness initial={[draftFromRow(run)]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Redigera' }))
    expect((screen.getByLabelText('RPE') as HTMLInputElement).value).toBe('8')
    expect(screen.queryByLabelText('RIR')).toBeNull()
    expect(rowFromDraft(latest.drafts[0]).prescription.sets[0]).toEqual({ time_s: 300, load: { kind: 'zone', value: 4 }, rpe: 8 })
  })

  it('watts and % of FTP are typed like kilos', () => {
    const bike: WorkoutRow = { id: 'r8', position: 0, exercise_id: 'e2', superset_group: null, prescription: { sets: [{ time_s: 1200, load: { kind: 'percent_ftp', value: 90 } }] }, exercise: { id: 'e2', name: 'Rodd', load_type: 'time', movement_pattern: 'locomotion', deleted: false } }
    render(<Harness initial={[draftFromRow(bike)]} />)
    expect(screen.getByTestId('row-summary-0').textContent).toBe('1 × 20 min @ 90 % av FTP')
    fireEvent.click(screen.getByRole('button', { name: 'Redigera' }))
    fireEvent.change(screen.getByLabelText('% av FTP'), { target: { value: '95' } })
    expect(rowFromDraft(latest.drafts[0]).prescription.sets[0].load).toEqual({ kind: 'percent_ftp', value: 95 })
    fireEvent.click(screen.getByRole('button', { name: 'Watt' }))
    fireEvent.change(screen.getByLabelText('Watt'), { target: { value: '210' } })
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
    fireEvent.click(within(screen.getByTestId('workout-row-0')).getByRole('button', { name: 'Redigera' }))
    fireEvent.change(screen.getByLabelText('Vila (s)'), { target: { value: '120' } })
    const payload = latest.drafts.map(rowFromDraft)
    expect(payload[0].prescription.rest_s).toBe(120)
    expect(payload[1].prescription).toBe(mixed.prescription)
    fireEvent.click(within(screen.getByTestId('workout-row-0')).getByRole('button', { name: 'Klar' }))

    // opened: the sets as stored, no inputs for them, and one way out
    fireEvent.click(within(screen.getByTestId('workout-row-1')).getByRole('button', { name: 'Redigera' }))
    expect(within(screen.getByTestId('stored-sets-r5')).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Set 120 min @ 75 % av maxpuls', 'Set 245 s @ Max', 'Set 3400 m @ Hårt'])
    expect(screen.queryByLabelText('Antal set')).toBeNull()
    expect(screen.queryByTestId('zone-0')).toBeNull()
    expect(latest.drafts.map(rowFromDraft)[1].prescription).toBe(mixed.prescription)

    fireEvent.click(screen.getByRole('button', { name: 'Gör om raden från första setet' }))
    expect(screen.getByLabelText('Antal set')).toBeTruthy()
    expect(latest.drafts.map(rowFromDraft)[1].prescription.sets).toEqual([1, 2, 3].map(() => ({ time_s: 1200, load: { kind: 'percent_max_hr', value: 75 } })))
  })

  it('"Variera per set" exposes one line per set and the payload carries per-set values', () => {
    render(<Harness initial={[draftFromRow(row('r1', 'e1', 'Knäböj'))]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Redigera' }))
    fireEvent.click(screen.getByRole('button', { name: 'Variera per set' }))
    expect(screen.getByText('Set 1')).toBeTruthy()
    expect(screen.getByText('Set 2')).toBeTruthy()
    const inputs = screen.getAllByLabelText('kg')
    expect(inputs).toHaveLength(2)
    fireEvent.change(inputs[1], { target: { value: '85' } })
    expect(rowFromDraft(latest.drafts[0]).prescription.sets.map((s) => s.load.value)).toEqual([80, 85])
  })
})
