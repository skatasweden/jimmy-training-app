import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useState } from 'react'
import i18n from '../../../locales'
import type { WorkoutSummary } from '@/hooks/useWorkouts'
import type { ProgramDay } from '@/hooks/usePrograms'
import { dayFromDraft, draftFromDay, type DayDraft } from '@/lib/program-days'

const library: WorkoutSummary[] = [
  { id: 'w1', org_id: 'o1', slug: 'pass-a', name: 'Pass A', description: null, est_duration_min: 45, tags: [], exercise_count: 3, cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '' },
  { id: 'w2', org_id: 'o1', slug: 'pass-b', name: 'Pass B', description: null, est_duration_min: null, tags: [], exercise_count: 1, cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '' },
]
const dup = vi.hoisted(() => ({ mutateAsync: vi.fn() }))
vi.mock('@/hooks/useWorkouts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useWorkouts')>()
  return { ...mod, useWorkouts: () => ({ data: library, isLoading: false, isError: false }), useDuplicateWorkout: () => dup }
})

import { WeeklyGridEditor } from './WeeklyGridEditor'

const day = (id: string, week: number, weekday: number, workout: { id: string; name: string } | null, label: string | null = null): ProgramDay => ({
  id, workout_id: workout?.id ?? null, sequence_index: null, week_number: week, weekday, slot: 1, label, notes: null, is_optional: false,
  workout: workout ? { id: workout.id, name: workout.name, est_duration_min: null, exercise_count: 2, deleted: false, cover_url: null } : null,
})

const latest: { drafts: DayDraft[]; weeks: number; log: string[] } = { drafts: [], weeks: 0, log: [] }
function Harness({ initial, weeks }: { initial: DayDraft[]; weeks: number }) {
  const [drafts, setDrafts] = useState(initial)
  const [length, setLength] = useState(weeks)
  latest.drafts = drafts
  latest.weeks = length
  return (
    <WeeklyGridEditor
      orgId="o1"
      drafts={drafts}
      onChange={(next, opts) => { latest.log.push(`days${opts?.structural ? ':structural' : ''}`); setDrafts(next) }}
      lengthWeeks={length}
      onLengthWeeks={(n) => { latest.log.push(`weeks:${n}`); setLength(n) }}
    />
  )
}

const cellChips = (week: number, wd: number) => Array.from(screen.getByTestId(`cell-${week}-${wd}`).querySelectorAll('button[aria-pressed]')).map((b) => b.getAttribute('title'))

describe('WeeklyGridEditor', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); latest.log = []; dup.mutateAsync.mockReset() })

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

  it('"+" in a cell opens the picker sheet for that cell; picking adds the day there; a rest day opens its editor', () => {
    render(<Harness weeks={1} initial={[]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till i vecka 1, Onsdag' }))
    expect(screen.getByRole('dialog', { name: 'Lägg till i vecka 1, Onsdag' })).toBeTruthy()
    const picker = within(screen.getByTestId('workout-picker'))
    fireEvent.click(picker.getByRole('button', { name: /Pass A/ }))
    expect(cellChips(1, 3)).toEqual(['Pass A'])
    expect(screen.queryByTestId('workout-picker')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till i vecka 1, Söndag' }))
    fireEvent.click(within(screen.getByTestId('workout-picker')).getByRole('button', { name: 'Lägg till vilodag' }))
    expect(cellChips(1, 7)).toEqual(['Vila'])
    expect(screen.queryByTestId('workout-picker')).toBeNull()
    // the new rest day is selected: its editor sheet is open, named after its cell
    expect(screen.getByTestId('day-editor')).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'Vecka 1, Söndag' })).toBeTruthy()
    expect(latest.drafts.map(dayFromDraft)).toEqual([
      { workout_id: 'w1', week_number: 1, weekday: 3, label: null, notes: null, is_optional: false, translations: {} },
      { workout_id: null, week_number: 1, weekday: 7, label: 'Vila', notes: null, is_optional: false, translations: {} },
    ])
  })

  it('selecting a day opens its sheet; weekday pills move it (id kept, appended in the new cell); ↑ reorders inside a cell; remove closes the sheet', () => {
    render(<Harness weeks={2} initial={[day('d1', 1, 1, { id: 'w1', name: 'Pass A' }), day('d2', 1, 1, { id: 'w2', name: 'Pass B' })].map(draftFromDay)} />)
    // select Pass B (slot 2) and move it up → slot 1
    fireEvent.click(within(screen.getByTestId('cell-1-1')).getByTitle('Pass B'))
    const editor = () => within(screen.getByTestId('day-editor'))
    expect(editor().getByText('Pass B')).toBeTruthy()
    fireEvent.click(editor().getByRole('button', { name: /Flytta upp/ }))
    expect(cellChips(1, 1)).toEqual(['Pass B', 'Pass A'])
    // the weekday is a set of pills, Monday pressed; Friday moves it
    const weekday = within(editor().getByRole('group', { name: 'Veckodag' }))
    expect(weekday.getByRole('button', { name: 'Mån' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(weekday.getByRole('button', { name: 'Fre' }))
    expect(cellChips(1, 1)).toEqual(['Pass A'])
    expect(cellChips(1, 5)).toEqual(['Pass B'])
    expect(within(editor().getByRole('group', { name: 'Veckodag' })).getByRole('button', { name: 'Fre' }).getAttribute('aria-pressed')).toBe('true')
    // move to week 2 via the week field
    const weekField = editor().getByLabelText('Vecka') as HTMLInputElement
    fireEvent.change(weekField, { target: { value: '2' } })
    fireEvent.blur(weekField)
    expect(cellChips(1, 5)).toEqual([])
    expect(cellChips(2, 5)).toEqual(['Pass B'])
    expect(latest.drafts.map(dayFromDraft)).toEqual([
      { id: 'd1', workout_id: 'w1', week_number: 1, weekday: 1, label: null, notes: null, is_optional: false, translations: {} },
      { id: 'd2', workout_id: 'w2', week_number: 2, weekday: 5, label: null, notes: null, is_optional: false, translations: {} },
    ])
    // remove it
    fireEvent.click(editor().getByRole('button', { name: 'Ta bort dagen' }))
    expect(cellChips(2, 5)).toEqual([])
    expect(screen.queryByTestId('day-editor')).toBeNull()
    expect(latest.drafts).toHaveLength(1)
  })

  it('drill-down: with workoutHref the day sheet links to the workout editor; "Klar" closes it', () => {
    render(
      <MemoryRouter>
        <WeeklyGridEditor orgId="o1" drafts={[day('d1', 1, 2, { id: 'w1', name: 'Pass A' })].map(draftFromDay)} onChange={() => {}} lengthWeeks={1} onLengthWeeks={() => {}} workoutHref={(id) => `/o/o1/train/build/workouts/${id}`} />
      </MemoryRouter>,
    )
    fireEvent.click(within(screen.getByTestId('cell-1-2')).getByTitle('Pass A'))
    expect(within(screen.getByTestId('day-editor')).getByRole('link', { name: 'Öppna passet' }).getAttribute('href')).toBe('/o/o1/train/build/workouts/w1')
    fireEvent.click(within(screen.getByTestId('day-editor')).getByRole('button', { name: 'Klar' }))
    expect(screen.queryByTestId('day-editor')).toBeNull()
  })

  it('Duplicera dagen: the copy is the next slot of the same cell, saved structurally, and its sheet opens', () => {
    render(<Harness weeks={1} initial={[day('d1', 1, 2, { id: 'w1', name: 'Pass A' }), day('d2', 1, 2, { id: 'w2', name: 'Pass B' })].map(draftFromDay)} />)
    fireEvent.click(within(screen.getByTestId('cell-1-2')).getByTitle('Pass A'))
    fireEvent.click(within(screen.getByTestId('day-editor')).getByRole('button', { name: 'Duplicera dagen' }))
    expect(cellChips(1, 2)).toEqual(['Pass A', 'Pass A', 'Pass B'])
    expect(latest.log).toEqual(['days:structural'])
    const chips = Array.from(screen.getByTestId('cell-1-2').querySelectorAll('button[aria-pressed]'))
    expect(chips.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false'])
    expect(latest.drafts.map(dayFromDraft)).toEqual([
      { id: 'd1', workout_id: 'w1', week_number: 1, weekday: 2, label: null, notes: null, is_optional: false, translations: {} },
      { workout_id: 'w1', week_number: 1, weekday: 2, label: null, notes: null, is_optional: false, translations: {} },
      { id: 'd2', workout_id: 'w2', week_number: 1, weekday: 2, label: null, notes: null, is_optional: false, translations: {} },
    ])
  })

  it('Duplicera dagen is disabled with the reason at 400 days', () => {
    const full = Array.from({ length: 400 }, (_, i) => day(`d${i}`, 1, 1, null, 'Vila'))
    render(<WeeklyGridEditor orgId="o1" drafts={full.map(draftFromDay)} onChange={() => {}} lengthWeeks={1} onLengthWeeks={() => {}} />)
    fireEvent.click(within(screen.getByTestId('cell-1-1')).getAllByTitle('Vila')[0]!)
    const editor = within(screen.getByTestId('day-editor'))
    expect((editor.getByRole('button', { name: 'Duplicera dagen' }) as HTMLButtonElement).disabled).toBe(true)
    expect(editor.getByText('Ett program får ha högst 400 dagar.')).toBeTruthy()
  })

  describe('Duplicera veckan', () => {
    const dupSheet = () => within(screen.getByTestId('duplicate-week-sheet'))
    const openDup = (week: number) => fireEvent.click(within(screen.getByTestId(`week-${week}`)).getByRole('button', { name: `Duplicera vecka ${week}` }))
    const plan = () => [day('a', 1, 1, { id: 'w1', name: 'Pass A' }), day('b', 1, 1, { id: 'w2', name: 'Pass B' }), day('c', 1, 4, null, 'Vila'), day('x', 2, 3, { id: 'w9', name: 'Pass X' })].map(draftFromDay)

    it('week 1 → week 2 (the default) replaces week 2 with copies: same weekdays and slot order, no ids', () => {
      render(<Harness weeks={3} initial={plan()} />)
      openDup(1)
      expect(screen.getByRole('dialog', { name: 'Duplicera vecka 1' })).toBeTruthy()
      const to = within(dupSheet().getByRole('group', { name: 'Till vecka' }))
      expect(to.getAllByRole('button').map((b) => b.textContent)).toEqual(['2', '3', 'Ny vecka (4)'])
      expect(to.getByRole('button', { name: '2' }).getAttribute('aria-pressed')).toBe('true')
      expect(dupSheet().getByText('Vecka 2 har redan 1 pass.')).toBeTruthy()
      expect(within(dupSheet().getByRole('group', { name: 'Det som redan finns i veckan' })).getByRole('button', { name: 'Ersätt' }).getAttribute('aria-pressed')).toBe('true')
      fireEvent.click(dupSheet().getByRole('button', { name: 'Duplicera' }))
      expect(screen.queryByTestId('duplicate-week-sheet')).toBeNull()
      expect(cellChips(2, 1)).toEqual(['Pass A', 'Pass B'])
      expect(cellChips(2, 4)).toEqual(['Vila'])
      expect(cellChips(2, 3)).toEqual([])
      expect(latest.log).toEqual(['days:structural'])
      expect(latest.weeks).toBe(3)
      const week2 = latest.drafts.filter((d) => d.week_number === 2).map(dayFromDraft)
      expect(week2).toEqual([
        { workout_id: 'w1', week_number: 2, weekday: 1, label: null, notes: null, is_optional: false, translations: {} },
        { workout_id: 'w2', week_number: 2, weekday: 1, label: null, notes: null, is_optional: false, translations: {} },
        { workout_id: null, week_number: 2, weekday: 4, label: 'Vila', notes: null, is_optional: false, translations: {} },
      ])
      // week 1 is untouched, ids kept
      expect(latest.drafts.filter((d) => d.week_number === 1).map((d) => d.id)).toEqual(['a', 'b', 'c'])
    })

    it('to a chosen week with Lägg till: the week keeps its own days and the copies follow them in each cell', () => {
      render(<Harness weeks={3} initial={[...plan(), ...[day('y', 3, 1, { id: 'w8', name: 'Pass Y' })].map(draftFromDay)]} />)
      openDup(1)
      fireEvent.click(within(dupSheet().getByRole('group', { name: 'Till vecka' })).getByRole('button', { name: '3' }))
      expect(dupSheet().getByText('Vecka 3 har redan 1 pass.')).toBeTruthy()
      fireEvent.click(within(dupSheet().getByRole('group', { name: 'Det som redan finns i veckan' })).getByRole('button', { name: 'Lägg till' }))
      fireEvent.click(dupSheet().getByRole('button', { name: 'Duplicera' }))
      expect(cellChips(3, 1)).toEqual(['Pass Y', 'Pass A', 'Pass B'])
      expect(cellChips(3, 4)).toEqual(['Vila'])
      // week 2 was not the target
      expect(cellChips(2, 3)).toEqual(['Pass X'])
    })

    it('to the new week: the program grows FIRST, then the days are saved; an empty target asks nothing', () => {
      render(<Harness weeks={2} initial={plan()} />)
      openDup(2)
      // week 2 is the last: the new week is the default; it is empty, so no Ersätt/Lägg till
      expect(within(dupSheet().getByRole('group', { name: 'Till vecka' })).getByRole('button', { name: 'Ny vecka (3)' }).getAttribute('aria-pressed')).toBe('true')
      expect(dupSheet().queryByRole('group', { name: 'Det som redan finns i veckan' })).toBeNull()
      fireEvent.click(dupSheet().getByRole('button', { name: 'Duplicera' }))
      expect(latest.log).toEqual(['weeks:3', 'days:structural'])
      expect(screen.getByTestId('week-3')).toBeTruthy()
      expect(cellChips(3, 3)).toEqual(['Pass X'])
      expect(cellChips(2, 3)).toEqual(['Pass X'])
    })

    it('an empty week cannot be duplicated; Avbryt closes without a change', () => {
      render(<Harness weeks={3} initial={plan()} />)
      const empty = within(screen.getByTestId('week-3')).getByRole('button', { name: 'Duplicera vecka 3' }) as HTMLButtonElement
      expect(empty.disabled).toBe(true)
      expect(empty.getAttribute('title')).toBe('Veckan är tom')
      openDup(1)
      fireEvent.click(dupSheet().getByRole('button', { name: 'Avbryt' }))
      expect(screen.queryByTestId('duplicate-week-sheet')).toBeNull()
      expect(latest.log).toEqual([])
    })

    describe('… med egna kopior av passen', () => {
      /** A server answer for POST …/workouts/:id/duplicate. */
      const copyOf = (id: string) => ({ id: `c-${id}`, name: `Pass ${id} (kopia)`, est_duration_min: 40, rows: [{}, {}, {}] })
      const deferred = () => {
        let resolve!: (v: unknown) => void
        let reject!: (e: unknown) => void
        const promise = new Promise((res, rej) => { resolve = res; reject = rej })
        return { promise, resolve, reject }
      }
      const week1 = () => [
        day('a', 1, 1, { id: 'w1', name: 'Pass A' }),
        day('b', 1, 3, { id: 'w1', name: 'Pass A' }),
        day('c', 1, 5, { id: 'w2', name: 'Pass B' }),
        day('d', 1, 7, null, 'Vila'),
        { ...day('e', 1, 6, { id: 'w7', name: 'Gammalt' }), workout: { id: 'w7', name: 'Gammalt', est_duration_min: null, exercise_count: 1, deleted: true, cover_url: null } },
      ].map(draftFromDay)

      it('copies each distinct live workout once, one at a time, shows the progress, then the new days point at the copies', async () => {
        const first = deferred()
        const second = deferred()
        dup.mutateAsync.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
        render(<Harness weeks={2} initial={week1()} />)
        openDup(1)
        expect(dupSheet().getByText('Varje pass kopieras, så du kan ändra vecka 2 utan att den här veckan ändras.')).toBeTruthy()
        fireEvent.click(dupSheet().getByLabelText('Med egna kopior av passen'))
        fireEvent.click(dupSheet().getByRole('button', { name: 'Duplicera' }))
        // sequential: the second copy is asked for only after the first answered
        expect(dup.mutateAsync.mock.calls).toEqual([['w1']])
        expect(dupSheet().getByRole('button', { name: 'Kopierar passen … (1 av 2)' })).toBeTruthy()
        expect((dupSheet().getByRole('button', { name: 'Avbryt' }) as HTMLButtonElement).disabled).toBe(true)
        await act(async () => { first.resolve(copyOf('w1')) })
        expect(dup.mutateAsync.mock.calls).toEqual([['w1'], ['w2']])
        expect(dupSheet().getByRole('button', { name: 'Kopierar passen … (2 av 2)' })).toBeTruthy()
        expect(latest.log).toEqual([])
        await act(async () => { second.resolve(copyOf('w2')) })
        await waitFor(() => expect(screen.queryByTestId('duplicate-week-sheet')).toBeNull())
        expect(latest.log).toEqual(['days:structural'])
        // a workout used twice is copied once and both days point at that copy; rest and deleted days are copied as they are
        const week2 = latest.drafts.filter((d) => d.week_number === 2)
        expect(week2.map((d) => [d.weekday, d.workout?.id ?? null])).toEqual([[1, 'c-w1'], [3, 'c-w1'], [5, 'c-w2'], [7, null], [6, 'w7']])
        expect(week2[0]!.workout).toEqual({ id: 'c-w1', name: 'Pass w1 (kopia)', est_duration_min: 40, exercise_count: 3, deleted: false })
        expect(cellChips(2, 1)).toEqual(['Pass w1 (kopia)'])
        // week 1 still uses the originals
        expect(latest.drafts.filter((d) => d.week_number === 1).map((d) => d.workout?.id ?? null)).toEqual(['w1', 'w1', 'w2', null, 'w7'])
      })

      it('a failing copy stops the flow: no day changes, the sheet stays open and says how far it got', async () => {
        dup.mutateAsync.mockResolvedValueOnce(copyOf('w1')).mockRejectedValueOnce(new Error('boom'))
        render(<Harness weeks={2} initial={week1()} />)
        openDup(1)
        fireEvent.click(dupSheet().getByLabelText('Med egna kopior av passen'))
        fireEvent.click(dupSheet().getByRole('button', { name: 'Duplicera' }))
        const alert = await screen.findByRole('alert')
        expect(alert.textContent).toBe('1 av 2 pass kopierades innan det blev fel. Kopiorna finns bland dina pass (”… (kopia)”). Inget ändrades i programmet. Något gick fel. Försök igen.')
        expect(dup.mutateAsync).toHaveBeenCalledTimes(2)
        expect(latest.log).toEqual([])
        expect(latest.drafts.filter((d) => d.week_number === 2)).toEqual([])
        expect(screen.getByTestId('duplicate-week-sheet')).toBeTruthy()
        expect(dupSheet().getByRole('button', { name: 'Duplicera' })).toBeTruthy()
      })

      it('without the box, or for a week of rest days only, nothing is copied', () => {
        render(<Harness weeks={3} initial={[day('r', 1, 7, null, 'Vila'), day('a', 3, 1, { id: 'w1', name: 'Pass A' })].map(draftFromDay)} />)
        openDup(1)
        expect(dupSheet().queryByLabelText('Med egna kopior av passen')).toBeNull()
        fireEvent.click(dupSheet().getByRole('button', { name: 'Duplicera' }))
        expect(dup.mutateAsync).not.toHaveBeenCalled()
        expect(cellChips(2, 7)).toEqual(['Vila'])
        openDup(3)
        expect(dupSheet().getByLabelText('Med egna kopior av passen')).toBeTruthy()
        fireEvent.click(dupSheet().getByRole('button', { name: 'Duplicera' }))
        expect(dup.mutateAsync).not.toHaveBeenCalled()
        expect(cellChips(4, 1)).toEqual(['Pass A'])
      })
    })

    it('the phone frame (320 px): the week title may shrink beside the pill, the sheet wraps its pills and its texts', () => {
      render(<Harness weeks={52} initial={[day('a', 52, 1, { id: 'w1', name: 'Valfri kondition (cykel/löpning/rodd/airbike/simning/längdskidor)' })].map(draftFromDay)} />)
      const pill = within(screen.getByTestId('week-52')).getByRole('button', { name: 'Duplicera vecka 52' })
      // our own short words never wrap; the title next to it is the one that gives way
      expect(pill.className).toContain('shrink-0')
      expect(pill.previousElementSibling?.className).toContain('min-w-0')
      expect(pill.textContent).toBe('Duplicera veckan')
      fireEvent.click(pill)
      // 52 weeks: 51 week pills and no "Ny vecka" (the default falls back to week 1) — they wrap inside the sheet
      const to = dupSheet().getByRole('group', { name: 'Till vecka' })
      expect(to.className).toContain('flex-wrap')
      expect(within(to).getAllByRole('button')).toHaveLength(51)
      expect(within(to).queryByRole('button', { name: /Ny vecka/ })).toBeNull()
      expect(within(to).getByRole('button', { name: '1' }).getAttribute('aria-pressed')).toBe('true')
      const own = dupSheet().getByLabelText('Med egna kopior av passen')
      expect(own.nextElementSibling?.className).toContain('min-w-0')
    })
  })
})
