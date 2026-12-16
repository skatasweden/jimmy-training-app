import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import i18n from '../../../locales'
import type { WorkoutSummary } from '@/hooks/useWorkouts'
import type { ProgramDay } from '@/hooks/usePrograms'
import { dayFromDraft, draftFromDay, type DayDraft } from '@/lib/program-days'

const library: WorkoutSummary[] = [
  { id: 'w1', org_id: 'o1', slug: 'pass-a', name: 'Pass A', description: null, est_duration_min: 45, tags: [], exercise_count: 3, cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '' },
  { id: 'w2', org_id: 'o1', slug: 'pass-b', name: 'Pass B', description: null, est_duration_min: null, tags: [], exercise_count: 1, cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '' },
]
vi.mock('@/hooks/useWorkouts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useWorkouts')>()
  return { ...mod, useWorkouts: () => ({ data: library, isLoading: false, isError: false }) }
})

import { WeeklyGridEditor } from './WeeklyGridEditor'

const day = (id: string, week: number, weekday: number, workout: { id: string; name: string } | null, label: string | null = null): ProgramDay => ({
  id, workout_id: workout?.id ?? null, sequence_index: null, week_number: week, weekday, slot: 1, label, notes: null, is_optional: false,
  workout: workout ? { id: workout.id, name: workout.name, est_duration_min: null, exercise_count: 2, deleted: false, cover_url: null } : null,
})

const latest: { drafts: DayDraft[]; weeks: number } = { drafts: [], weeks: 0 }
function Harness({ initial, weeks }: { initial: DayDraft[]; weeks: number }) {
  const [drafts, setDrafts] = useState(initial)
  const [length, setLength] = useState(weeks)
  latest.drafts = drafts
  latest.weeks = length
  return <WeeklyGridEditor orgId="o1" drafts={drafts} onChange={setDrafts} lengthWeeks={length} onLengthWeeks={setLength} />
}

const cellChips = (week: number, wd: number) => Array.from(screen.getByTestId(`cell-${week}-${wd}`).querySelectorAll('button[aria-pressed]')).map((b) => b.getAttribute('title'))

describe('WeeklyGridEditor (slice 5)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })

  it('renders weeks × 7 cells with the planned days in slot order; add/remove week rules', () => {
    render(<Harness weeks={2} initial={[day('d1', 1, 1, { id: 'w1', name: 'Pass A' }), day('d2', 1, 1, { id: 'w2', name: 'Pass B' }), day('d3', 2, 7, null, 'Vila')].map(draftFromDay)} />)
    expect(screen.getByTestId('week-1')).toBeTruthy()
    expect(screen.getByTestId('week-2')).toBeTruthy()
    expect(screen.queryByTestId('week-3')).toBeNull()
    expect(cellChips(1, 1)).toEqual(['Pass A', 'Pass B'])
    expect(cellChips(2, 7)).toEqual(['Vila'])
    expect(cellChips(1, 2)).toEqual([])
    // last week has a day → cannot be removed; add a week → 3, now removable
    expect((screen.getByRole('button', { name: 'Ta bort sista veckan' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till vecka' }))
    expect(latest.weeks).toBe(3)
    expect(screen.getByTestId('week-3')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Ta bort sista veckan' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Ta bort sista veckan' }))
    expect(latest.weeks).toBe(2)
  })

  it('"+" in a cell opens the picker for that cell; picking adds the day there; rest day too', () => {
    render(<Harness weeks={1} initial={[]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till i vecka 1, Onsdag' }))
    const picker = screen.getByTestId('workout-picker')
    expect(within(picker).getByText('Lägg till i vecka 1, Onsdag')).toBeTruthy()
    fireEvent.click(within(picker).getByText('Pass A'))
    expect(cellChips(1, 3)).toEqual(['Pass A'])
    expect(screen.queryByTestId('workout-picker')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till i vecka 1, Söndag' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till vilodag' }))
    expect(cellChips(1, 7)).toEqual(['Vila'])
    // the new rest day is selected: its editor is open
    expect(screen.getByTestId('day-editor')).toBeTruthy()
    expect(latest.drafts.map(dayFromDraft)).toEqual([
      { workout_id: 'w1', week_number: 1, weekday: 3, label: null, notes: null, is_optional: false, translations: {} },
      { workout_id: null, week_number: 1, weekday: 7, label: 'Vila', notes: null, is_optional: false, translations: {} },
    ])
  })

  it('selecting a day opens the editor; weekday chips move it (id kept, appended in the new cell); ↑ reorders inside a cell; × removes', () => {
    render(<Harness weeks={2} initial={[day('d1', 1, 1, { id: 'w1', name: 'Pass A' }), day('d2', 1, 1, { id: 'w2', name: 'Pass B' })].map(draftFromDay)} />)
    // select Pass B (slot 2) and move it up → slot 1
    fireEvent.click(within(screen.getByTestId('cell-1-1')).getByTitle('Pass B'))
    const editor = screen.getByTestId('day-editor')
    fireEvent.click(within(editor).getByRole('button', { name: 'Flytta upp' }))
    expect(cellChips(1, 1)).toEqual(['Pass B', 'Pass A'])
    // move it to Friday via the weekday chips
    fireEvent.click(within(screen.getByTestId('day-editor')).getByRole('button', { name: 'Fre' }))
    expect(cellChips(1, 1)).toEqual(['Pass A'])
    expect(cellChips(1, 5)).toEqual(['Pass B'])
    // move to week 2 via the week field
    const weekField = within(screen.getByTestId('day-editor')).getByLabelText('Vecka') as HTMLInputElement
    fireEvent.change(weekField, { target: { value: '2' } })
    fireEvent.blur(weekField)
    expect(cellChips(1, 5)).toEqual([])
    expect(cellChips(2, 5)).toEqual(['Pass B'])
    expect(latest.drafts.map(dayFromDraft)).toEqual([
      { id: 'd1', workout_id: 'w1', week_number: 1, weekday: 1, label: null, notes: null, is_optional: false, translations: {} },
      { id: 'd2', workout_id: 'w2', week_number: 2, weekday: 5, label: null, notes: null, is_optional: false, translations: {} },
    ])
    // remove it
    fireEvent.click(within(screen.getByTestId('day-editor')).getByRole('button', { name: 'Ta bort dagen' }))
    expect(cellChips(2, 5)).toEqual([])
    expect(screen.queryByTestId('day-editor')).toBeNull()
    expect(latest.drafts).toHaveLength(1)
  })
})
