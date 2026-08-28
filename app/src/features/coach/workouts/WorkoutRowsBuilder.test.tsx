import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useState } from 'react'
import i18n from '../../../locales'
import type { Exercise } from '@/hooks/useExercises'
import { draftFromRow, rowFromDraft, type RowDraft } from '@/lib/prescription'
import type { WorkoutRow } from '@/hooks/useWorkouts'

const library: Exercise[] = [
  { id: 'e1', org_id: 'o1', slug: 'knaboj', name: 'Knäböj', name_en: null, description: null, movement_pattern: 'squat', primary_muscles: [], secondary_muscles: [], equipment: [], load_type: 'weight', video_url: null, media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '' },
  { id: 'e2', org_id: 'o1', slug: 'rodd', name: 'Rodd', name_en: null, description: null, movement_pattern: 'locomotion', primary_muscles: [], secondary_muscles: [], equipment: [], load_type: 'time', video_url: null, media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '' },
]
vi.mock('@/hooks/useExercises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExercises')>()
  return { ...mod, useExercises: () => ({ data: library, isLoading: false, isError: false }) }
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
    expect(screen.getByTestId('row-summary-0').textContent).toBe('3 × 120 s')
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
