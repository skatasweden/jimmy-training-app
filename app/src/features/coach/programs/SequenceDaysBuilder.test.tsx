import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useState } from 'react'
import i18n from '../../../locales'
import type { WorkoutSummary } from '@/hooks/useWorkouts'
import type { ProgramDay } from '@/hooks/usePrograms'
import { dayFromDraft, draftFromDay, type DayDraft } from '@/lib/program-days'

const library: WorkoutSummary[] = [
  { id: 'w1', org_id: 'o1', slug: 'pass-a', name: 'Pass A', description: null, est_duration_min: 45, tags: [], exercise_count: 3, cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '' },
  { id: 'w2', org_id: 'o1', slug: 'pass-b', name: 'Pass B', description: null, est_duration_min: null, tags: ['kondition'], exercise_count: 1, cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '' },
]
vi.mock('@/hooks/useWorkouts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useWorkouts')>()
  return { ...mod, useWorkouts: () => ({ data: library, isLoading: false, isError: false }) }
})

import { SequenceDaysBuilder } from './SequenceDaysBuilder'

const day = (id: string, workout: { id: string; name: string } | null, label: string | null = null): ProgramDay => ({
  id, workout_id: workout?.id ?? null, sequence_index: 1, week_number: null, weekday: null, slot: 1, label, notes: null, is_optional: false,
  workout: workout ? { id: workout.id, name: workout.name, est_duration_min: null, exercise_count: 2, deleted: false, cover_url: null } : null,
})

/** Harness: owns the drafts like the editor page does and exposes the latest value. */
const latest: { drafts: DayDraft[] } = { drafts: [] }
function Harness({ initial }: { initial: DayDraft[] }) {
  const [drafts, setDrafts] = useState(initial)
  latest.drafts = drafts
  return <SequenceDaysBuilder orgId="o1" drafts={drafts} onChange={setDrafts} />
}

const titles = () => screen.getAllByTestId(/^day-title-\d+$/).map((el) => el.textContent)

describe('SequenceDaysBuilder (slice 5)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })

  it('drill-down: with workoutHref the day title links to the workout editor; structural changes flag opts.structural', () => {
    const onChange = vi.fn()
    render(
      <MemoryRouter>
        <SequenceDaysBuilder
          orgId="o1"
          drafts={[day('d1', { id: 'w1', name: 'Pass A' })].map(draftFromDay)}
          onChange={onChange}
          workoutHref={(id) => `/o/o1/coach/workouts/${id}`}
          linkState={{ from: { label: 'Grundblock', to: '/coach/programs/p1' } }}
        />
      </MemoryRouter>,
    )
    const link = screen.getByRole('link', { name: 'Pass A' })
    expect(link.getAttribute('href')).toBe('/o/o1/coach/workouts/w1')
    fireEvent.click(within(screen.getByTestId('program-day-0')).getByRole('button', { name: 'Ta bort dagen' }))
    expect(onChange).toHaveBeenCalledWith([], { structural: true })
  })

  it('renders days with "Dag N", rest badge and titles; ↑/↓ reorder; × removes; ids survive in the payload', () => {
    render(<Harness initial={[day('d1', { id: 'w1', name: 'Pass A' }, 'Ben'), day('d2', null, 'Vila'), day('d3', { id: 'w2', name: 'Pass B' })].map(draftFromDay)} />)
    expect(titles()).toEqual(['Ben', 'Vila', 'Pass B'])
    expect(screen.getByText('Dag 1')).toBeTruthy()
    expect(screen.getByText('Dag 3')).toBeTruthy()
    expect(within(screen.getByTestId('program-day-1')).getByText('Vila', { selector: 'span.inline-block' })).toBeTruthy()

    const first = screen.getByTestId('program-day-0')
    expect((within(first).getByRole('button', { name: 'Flytta upp' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(first).getByRole('button', { name: 'Flytta ner' }))
    expect(titles()).toEqual(['Vila', 'Ben', 'Pass B'])
    fireEvent.click(within(screen.getByTestId('program-day-2')).getByRole('button', { name: 'Flytta upp' }))
    expect(titles()).toEqual(['Vila', 'Pass B', 'Ben'])
    fireEvent.click(within(screen.getByTestId('program-day-1')).getByRole('button', { name: 'Ta bort dagen' }))
    expect(titles()).toEqual(['Vila', 'Ben'])
    // payload: ids preserved, positions come from order, sequence never carries week/weekday
    expect(latest.drafts.map(dayFromDraft)).toEqual([
      { id: 'd2', workout_id: null, label: 'Vila', notes: null, is_optional: false, translations: {} },
      { id: 'd1', workout_id: 'w1', label: 'Ben', notes: null, is_optional: false, translations: {} },
    ])
  })

  it('adds a workout from the picker and a rest day; the rest day opens for editing', () => {
    render(<Harness initial={[]} />)
    expect(screen.getByText('Inga dagar ännu. Lägg till det första passet eller en vilodag.')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Lägg till pass' })[0])
    const picker = screen.getByTestId('workout-picker')
    fireEvent.change(within(picker).getByPlaceholderText('Sök pass …'), { target: { value: 'b' } })
    expect(within(picker).queryByText('Pass A')).toBeNull()
    fireEvent.click(within(picker).getByText('Pass B'))
    expect(titles()).toEqual(['Pass B'])
    expect(screen.queryByTestId('workout-picker')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Lägg till pass' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till vilodag' }))
    expect(titles()).toEqual(['Pass B', 'Vila'])
    // the rest day is expanded: its label field is visible and editable
    const restLabel = within(screen.getByTestId('program-day-1')).getByLabelText('Rubrik') as HTMLInputElement
    expect(restLabel.value).toBe('Vila')
    fireEvent.change(restLabel, { target: { value: 'Aktiv vila' } })
    expect(titles()).toEqual(['Pass B', 'Aktiv vila'])
    expect(latest.drafts.map(dayFromDraft)).toEqual([
      { workout_id: 'w2', label: null, notes: null, is_optional: false, translations: {} },
      { workout_id: null, label: 'Aktiv vila', notes: null, is_optional: false, translations: {} },
    ])
  })

  it('"Redigera" opens label/notes/valfritt; valfritt shows a badge', () => {
    render(<Harness initial={[day('d1', { id: 'w1', name: 'Pass A' })].map(draftFromDay)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Redigera' }))
    fireEvent.click(screen.getByLabelText('Valfritt pass'))
    fireEvent.change(screen.getByLabelText('Anteckning'), { target: { value: 'Lugnt tempo.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Klar' }))
    expect(screen.getByText('Valfritt')).toBeTruthy()
    expect(screen.getByText('Lugnt tempo.')).toBeTruthy()
    expect(latest.drafts.map(dayFromDraft)).toEqual([{ id: 'd1', workout_id: 'w1', label: null, notes: 'Lugnt tempo.', is_optional: true, translations: {} }])
  })
})
