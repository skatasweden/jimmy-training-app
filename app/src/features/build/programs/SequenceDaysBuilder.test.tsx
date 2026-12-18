import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { act, useState } from 'react'
import i18n from '../../../locales'
import type { WorkoutSummary } from '@/hooks/useWorkouts'
import type { ProgramDay } from '@/hooks/usePrograms'
import { dayFromDraft, draftFromDay, type DayDraft } from '@/lib/program-days'

const library: WorkoutSummary[] = [
  { id: 'w1', org_id: 'o1', slug: 'pass-a', name: 'Pass A', description: null, est_duration_min: 45, tags: [], exercise_count: 3, cover: null, cover_url: 'https://img/w1.jpg', created_by: null, created_at: '', updated_at: '' },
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
const latest: { drafts: DayDraft[]; structural: boolean[]; set: (d: DayDraft[]) => void } = { drafts: [], structural: [], set: () => {} }
function Harness({ initial }: { initial: DayDraft[] }) {
  const [drafts, setDrafts] = useState(initial)
  latest.drafts = drafts
  latest.set = setDrafts
  return <SequenceDaysBuilder orgId="o1" drafts={drafts} onChange={(next, opts) => { latest.structural.push(!!opts?.structural); setDrafts(next) }} />
}

const titles = () => screen.getAllByTestId(/^day-title-\d+$/).map((el) => el.textContent)
const openDay = (i: number) => fireEvent.click(screen.getByTestId(`day-title-${i}`))
const sheet = () => within(screen.getByTestId('day-sheet'))

describe('SequenceDaysBuilder', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); latest.structural = [] })

  it('drill-down: with workoutHref the day sheet links to the workout editor; removing flags opts.structural', () => {
    const onChange = vi.fn()
    render(
      <MemoryRouter>
        <SequenceDaysBuilder
          orgId="o1"
          drafts={[day('d1', { id: 'w1', name: 'Pass A' })].map(draftFromDay)}
          onChange={onChange}
          workoutHref={(id) => `/o/o1/train/build/workouts/${id}`}
          linkState={{ from: { label: 'Grundblock', to: '/train/build/programs/p1' } }}
        />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('link')).toBeNull()
    openDay(0)
    expect(screen.getByRole('dialog', { name: 'Dag 1 · Pass A' })).toBeTruthy()
    expect(sheet().getByRole('link', { name: 'Öppna passet' }).getAttribute('href')).toBe('/o/o1/train/build/workouts/w1')
    fireEvent.click(sheet().getByRole('button', { name: 'Ta bort dagen' }))
    expect(onChange).toHaveBeenCalledWith([], { structural: true })
  })

  it('renders days with "Dag N", rest badge, titles and covers; the sheet moves and removes; ids survive in the payload', () => {
    render(<Harness initial={[day('d1', { id: 'w1', name: 'Pass A' }, 'Ben'), day('d2', null, 'Vila'), day('d3', { id: 'w2', name: 'Pass B' })].map(draftFromDay)} />)
    expect(titles()).toEqual(['Ben', 'Vila', 'Pass B'])
    expect(within(screen.getByTestId('program-day-0')).getByText('Dag 1 · 2 övningar')).toBeTruthy()
    expect(within(screen.getByTestId('program-day-2')).getByText('Dag 3 · 2 övningar')).toBeTruthy()
    // the cover comes from the workout list; a rest day shows the rest badge beside its title
    expect(screen.getByTestId('program-day-0').querySelector('img')?.getAttribute('src')).toBe('https://img/w1.jpg')
    expect(within(screen.getByTestId('program-day-1')).getAllByText('Vila')).toHaveLength(2)
    expect(within(screen.getByTestId('program-day-0')).queryByRole('button', { name: /Flytta/ })).toBeNull()

    openDay(0)
    expect((sheet().getByRole('button', { name: /Flytta upp/ }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(sheet().getByRole('button', { name: /Flytta ner/ }))
    expect(titles()).toEqual(['Vila', 'Ben', 'Pass B'])
    expect(latest.structural.at(-1)).toBe(true)
    fireEvent.click(sheet().getByRole('button', { name: 'Klar' }))
    expect(screen.queryByTestId('day-sheet')).toBeNull()

    openDay(2)
    expect((sheet().getByRole('button', { name: /Flytta ner/ }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(sheet().getByRole('button', { name: /Flytta upp/ }))
    expect(titles()).toEqual(['Vila', 'Pass B', 'Ben'])
    fireEvent.click(sheet().getByRole('button', { name: 'Ta bort dagen' }))
    expect(screen.queryByTestId('day-sheet')).toBeNull()
    expect(titles()).toEqual(['Vila', 'Ben'])
    // payload: ids preserved, positions come from order, sequence never carries week/weekday
    expect(latest.drafts.map(dayFromDraft)).toEqual([
      { id: 'd2', workout_id: null, label: 'Vila', notes: null, is_optional: false, translations: {} },
      { id: 'd1', workout_id: 'w1', label: 'Ben', notes: null, is_optional: false, translations: {} },
    ])
  })

  it('adds a workout from the picker sheet and a rest day; the rest day is edited in its sheet', () => {
    render(<Harness initial={[]} />)
    expect(screen.getByText('Inga dagar ännu. Lägg till det första passet eller en vilodag.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till pass' }))
    const picker = within(screen.getByTestId('workout-picker'))
    fireEvent.change(picker.getByPlaceholderText('Sök pass …'), { target: { value: 'b' } })
    expect(picker.queryByText('Pass A')).toBeNull()
    fireEvent.click(picker.getByRole('button', { name: /Pass B/ }))
    expect(titles()).toEqual(['Pass B'])
    expect(screen.queryByTestId('workout-picker')).toBeNull()
    expect(latest.structural.at(-1)).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Lägg till pass' }))
    fireEvent.click(within(screen.getByTestId('workout-picker')).getByRole('button', { name: 'Lägg till vilodag' }))
    expect(titles()).toEqual(['Pass B', 'Vila'])
    expect(screen.queryByTestId('workout-picker')).toBeNull()

    openDay(1)
    const restLabel = sheet().getByLabelText('Rubrik') as HTMLInputElement
    expect(restLabel.value).toBe('Vila')
    fireEvent.change(restLabel, { target: { value: 'Aktiv vila' } })
    expect(titles()).toEqual(['Pass B', 'Aktiv vila'])
    expect(latest.structural.at(-1)).toBe(false) // a text edit is not structural
    expect(latest.drafts.map(dayFromDraft)).toEqual([
      { workout_id: 'w2', label: null, notes: null, is_optional: false, translations: {} },
      { workout_id: null, label: 'Aktiv vila', notes: null, is_optional: false, translations: {} },
    ])
  })

  it('the day sheet edits notes and valfritt; valfritt shows a badge on the row', () => {
    render(<Harness initial={[day('d1', { id: 'w1', name: 'Pass A' })].map(draftFromDay)} />)
    openDay(0)
    fireEvent.click(sheet().getByLabelText('Valfritt pass'))
    fireEvent.change(sheet().getByLabelText('Anteckning'), { target: { value: 'Lugnt tempo.' } })
    fireEvent.click(sheet().getByRole('button', { name: 'Klar' }))
    expect(within(screen.getByTestId('program-day-0')).getByText('Valfritt')).toBeTruthy()
    expect(latest.drafts.map(dayFromDraft)).toEqual([{ id: 'd1', workout_id: 'w1', label: null, notes: 'Lugnt tempo.', is_optional: true, translations: {} }])
  })

  it('Duplicera dagen: the copy lands right after the day (same workout and label, no id), the save is structural, and the sheet moves to the copy — also after its save adopts the server id (the editor keeps the key)', () => {
    render(<Harness initial={[day('d1', { id: 'w1', name: 'Pass A' }), day('d2', { id: 'w2', name: 'Pass B' }, 'Intervaller'), day('d3', null, 'Vila')].map(draftFromDay)} />)
    openDay(1)
    fireEvent.click(sheet().getByRole('button', { name: 'Duplicera dagen' }))
    expect(titles()).toEqual(['Pass A', 'Intervaller', 'Intervaller', 'Vila'])
    expect(latest.structural.at(-1)).toBe(true)
    expect(latest.drafts.map(dayFromDraft)[2]).toEqual({ workout_id: 'w2', label: 'Intervaller', notes: null, is_optional: false, translations: {} })
    // the sheet now edits the copy (Dag 3), not the original
    expect(screen.getByRole('dialog', { name: 'Dag 3 · Intervaller' })).toBeTruthy()
    // the editor's save gives the copy its server id and keeps its key: the sheet stays on it
    act(() => latest.set(latest.drafts.map((d, i) => (i === 2 ? { ...d, id: 's9' } : d))))
    expect(screen.getByRole('dialog', { name: 'Dag 3 · Intervaller' })).toBeTruthy()
    fireEvent.change(sheet().getByLabelText('Rubrik'), { target: { value: 'Intervaller 2' } })
    expect(titles()).toEqual(['Pass A', 'Intervaller', 'Intervaller 2', 'Vila'])
    expect(latest.drafts[2]!.id).toBe('s9')
  })
})
