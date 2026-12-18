import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { Exercise } from '@/hooks/useExercises'
import type { Program, ProgramDay, ProgramDayInput } from '@/hooks/usePrograms'
import type { Workout, WorkoutRow, WorkoutRowInput, WorkoutSummary } from '@/hooks/useWorkouts'
import { mockViewport, unmockViewport } from '@/test/viewport'

const ex = (id: string, name: string): Exercise => ({
  id, org_id: null, slug: id, name, name_en: null, translations: {}, description: null, movement_pattern: 'squat', primary_muscles: [], secondary_muscles: [],
  equipment: ['barbell'], load_type: 'weight', video_url: null, media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '',
})
const row = (id: string, exerciseId: string, name: string, position: number): WorkoutRow => ({
  id, position, exercise_id: exerciseId, superset_group: null,
  prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }], rest_s: 90 },
  exercise: { id: exerciseId, name, load_type: 'weight', movement_pattern: 'squat', deleted: false },
})
const workout = (id: string, name: string, rows: WorkoutRow[]): Workout => ({
  id, org_id: 'o1', slug: id, name, description: null, est_duration_min: null, tags: [], cover: null, cover_url: null, rows,
  coach: { steps: [], totals: { steps: rows.length, timed_steps: 0, work_s: 0, rest_s: 0, estimated_s: 600 }, warnings: [] },
  created_by: null, created_at: '', updated_at: '',
})
const summary = (w: Workout): WorkoutSummary => ({ ...w, exercise_count: w.rows.length })

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Mitt' }, role: 'owner' }) }))

const h = vi.hoisted(() => ({
  workouts: {} as Record<string, Workout>,
  library: [] as Exercise[],
  mutating: 0,
  putRows: null as unknown as ReturnType<typeof vi.fn<(workoutId: string, rows: WorkoutRowInput[]) => Promise<unknown>>>,
  putDays: null as unknown as ReturnType<typeof vi.fn<(days: ProgramDayInput[]) => Promise<unknown>>>,
  duplicate: null as unknown as ReturnType<typeof vi.fn<(id: string) => Promise<unknown>>>,
  create: null as unknown as ReturnType<typeof vi.fn<(input: { name: string }) => Promise<unknown>>>,
  idle: () => ({ mutateAsync: () => Promise.resolve(), isPending: false }),
}))
h.putRows = vi.fn()
h.putDays = vi.fn()
h.duplicate = vi.fn()
h.create = vi.fn()

vi.mock('@tanstack/react-query', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@tanstack/react-query')>()
  return { ...mod, useIsMutating: () => h.mutating }
})
vi.mock('@/hooks/useWorkouts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useWorkouts')>()
  return {
    ...mod,
    useWorkouts: () => ({ data: Object.values(h.workouts).map(summary), isLoading: false, isError: false }),
    useWorkout: (_o: string, id: string) => ({ data: h.workouts[id], isLoading: false }),
    useUpdateWorkout: h.idle,
    useReplaceWorkoutRows: (_o: string, id: string) => ({ mutateAsync: (rows: WorkoutRowInput[]) => h.putRows(id, rows), isPending: false }),
    useDeleteWorkout: h.idle,
    useDuplicateWorkout: () => ({ mutateAsync: h.duplicate, isPending: false }),
    useCreateWorkout: () => ({ mutateAsync: h.create, isPending: false }),
    useUploadWorkoutCover: h.idle,
    useRemoveWorkoutCover: h.idle,
  }
})
vi.mock('@/hooks/usePrograms', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/usePrograms')>()
  return {
    ...mod,
    usePrograms: () => ({ data: [] }),
    useUpdateProgram: () => ({ mutateAsync: () => Promise.resolve({}), isPending: false }),
    useReplaceProgramDays: () => ({ mutateAsync: h.putDays, isPending: false }),
    useDeleteProgram: h.idle,
    useDuplicateProgram: h.idle,
    useUploadProgramCover: h.idle,
    useRemoveProgramCover: h.idle,
  }
})
vi.mock('@/hooks/useExercises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExercises')>()
  return {
    ...mod,
    useExercises: () => ({ data: h.library, isLoading: false, isError: false }),
    useExerciseImages: () => ({ data: {} }),
    useExerciseMediaUrls: () => ({ data: undefined }),
    useCreateExercise: () => ({ mutateAsync: vi.fn(), isPending: false }),
  }
})

import { useProgramEditor } from '../programs/useProgramEditor'
import { ProgramStudio } from './ProgramStudio'
import { EditLoaded } from '../programs/ProgramEditorPage'

const dayOf = (id: string, w: Workout | null, cell: [number, number] | null = null, label: string | null = null): ProgramDay => ({
  id, workout_id: w?.id ?? null, sequence_index: cell ? null : 1, week_number: cell?.[0] ?? null, weekday: cell?.[1] ?? null, slot: 1, label, notes: null, is_optional: false,
  workout: w ? { id: w.id, name: w.name, est_duration_min: null, exercise_count: w.rows.length, deleted: false, cover_url: null } : null,
})
const programOf = (mode: 'sequence' | 'weekly', days: ProgramDay[], weeks: number | null = null): Program => ({
  id: 'p1', org_id: 'o1', slug: 'p', name: 'Höstkraft', description: null, category: null, schedule_mode: mode, length_weeks: weeks,
  is_template: false, visibility: 'private', cover: null, cover_url: null, days, created_by: null, created_at: '', updated_at: '',
})

function Harness({ program }: { program: Program }) {
  const editor = useProgramEditor(program)
  return <ProgramStudio editor={editor} />
}
const renderStudio = (p: Program, url = '/') => render(<MemoryRouter initialEntries={[url]}><Harness program={p} /></MemoryRouter>)
const rowNames = () => screen.queryAllByTestId(/^row-name-\d+$/).map((b) => b.textContent)

describe('the program studio (≥ lg)', () => {
  let w1: Workout, w2: Workout
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    h.mutating = 0
    w1 = workout('w1', 'Benpass', [row('r1', 'e1', 'Knäböj', 0)])
    w2 = workout('w2', 'Överkropp', [row('r2', 'e2', 'Rodd', 0), row('r3', 'e3', 'Bänkpress', 1)])
    h.workouts = { w1, w2 }
    h.library = [ex('e1', 'Knäböj'), ex('e2', 'Rodd'), ex('e3', 'Bänkpress'), ex('x1', 'Utfall')]
    h.putRows.mockReset()
    h.putRows.mockImplementation(async (id, rows) => ({ ...h.workouts[id]!, rows: rows.map((r, position) => ({ id: r.id ?? `n${position}`, position, exercise_id: r.exercise_id, superset_group: r.superset_group ?? null, prescription: r.prescription, exercise: null })) }))
    h.putDays.mockReset()
    h.putDays.mockImplementation(async (days) => programOf('weekly', days.map((d, i) => ({ ...dayOf(d.id ?? `s${i}`, d.workout_id ? h.workouts[d.workout_id] ?? null : null, d.week_number ? [d.week_number, d.weekday!] : null, d.label ?? null) }))))
    h.duplicate.mockReset()
    h.create.mockReset()
    mockViewport(1300)
  })
  afterEach(() => { unmockViewport(); vi.useRealTimers() })

  it('opens on the first day with its workout\'s rows; selecting another day shows that workout', () => {
    renderStudio(programOf('sequence', [dayOf('d1', w1), dayOf('d2', w2), dayOf('d3', null, null, 'Vila')]))
    expect(screen.getByTestId('studio')).toBeTruthy()
    expect(screen.getByTestId('day-place').textContent).toBe('Dag 1')
    expect(rowNames()).toEqual(['Knäböj'])
    fireEvent.click(screen.getByTestId('outline-day-title-1'))
    expect(screen.getByTestId('day-title').textContent).toBe('Överkropp')
    expect(rowNames()).toEqual(['Rodd', 'Bänkpress'])
  })

  it('?day=<id> opens that day', () => {
    renderStudio(programOf('sequence', [dayOf('d1', w1), dayOf('d2', w2)]), '/?day=d2')
    expect(screen.getByTestId('day-place').textContent).toBe('Dag 2')
  })

  it('+ in the library adds a row to THAT day\'s workout (one rows PUT, with its id)', async () => {
    renderStudio(programOf('sequence', [dayOf('d1', w1), dayOf('d2', w2)]))
    fireEvent.click(screen.getByTestId('outline-day-title-1'))
    fireEvent.click(screen.getByTestId('row-name-0'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Lägg till Utfall' })) })
    expect(rowNames()).toEqual(['Rodd', 'Utfall', 'Bänkpress'])
    expect(h.putRows).toHaveBeenCalledTimes(1)
    expect(h.putRows.mock.calls[0]![0]).toBe('w2')
    expect(h.putRows.mock.calls[0]![1].map((r) => r.exercise_id)).toEqual(['e2', 'x1', 'e3'])
  })

  it('switching day saves a pending edit of the day you leave (the unmount flush)', async () => {
    vi.useFakeTimers()
    renderStudio(programOf('sequence', [dayOf('d1', w1), dayOf('d2', w2)]))
    fireEvent.change(within(screen.getByTestId('compact-0')).getByLabelText('Vila (s) · Knäböj'), { target: { value: '150' } })
    expect(h.putRows).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(screen.getByTestId('outline-day-title-1')) })
    expect(h.putRows).toHaveBeenCalledTimes(1)
    expect(h.putRows.mock.calls[0]![0]).toBe('w1')
    expect(h.putRows.mock.calls[0]![1][0]!.prescription.rest_s).toBe(150)
  })

  it('a day with an invalid row is not left: the switch is blocked with the reason on that row, nothing is dropped', async () => {
    vi.useFakeTimers()
    renderStudio(programOf('sequence', [dayOf('d1', w1), dayOf('d2', w2)]))
    fireEvent.change(within(screen.getByTestId('compact-0')).getByLabelText('Antal set · Knäböj'), { target: { value: '' } })
    await act(async () => { fireEvent.click(screen.getByTestId('outline-day-title-1')) })
    expect(screen.getByTestId('day-place').textContent).toBe('Dag 1')
    expect(screen.getByTestId('day-leave-blocked').textContent).toBe('Rätta den markerade övningen först — annars sparas den inte.')
    expect(screen.getByTestId('studio-row-0').getAttribute('data-selected')).toBe('true')
    expect(h.putRows).not.toHaveBeenCalled()
    // fixed → the switch goes through and the edit is saved on the way out
    fireEvent.change(within(screen.getByTestId('compact-0')).getByLabelText('Antal set · Knäböj'), { target: { value: '4' } })
    expect(screen.queryByTestId('day-leave-blocked')).toBeNull()
    await act(async () => { fireEvent.click(screen.getByTestId('outline-day-title-1')) })
    expect(screen.getByTestId('day-place').textContent).toBe('Dag 2')
    expect(h.putRows).toHaveBeenCalledTimes(1)
    expect(h.putRows.mock.calls[0]![1][0]!.prescription.sets).toHaveLength(4)
  })

  it('the save on leaving a day failed: the chip says so (never "Sparad") and its retry saves that workout again', async () => {
    renderStudio(programOf('sequence', [dayOf('d1', w1), dayOf('d2', w2)]))
    h.putRows.mockRejectedValueOnce(new Error('boom'))
    fireEvent.change(within(screen.getByTestId('compact-0')).getByLabelText('Vila (s) · Knäböj'), { target: { value: '150' } })
    await act(async () => { fireEvent.click(screen.getByTestId('outline-day-title-1')) })
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    expect(screen.getByTestId('day-place').textContent).toBe('Dag 2')
    expect(screen.getByText('Kunde inte spara.')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Försök igen' })) })
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    expect(h.putRows).toHaveBeenCalledTimes(2)
    expect(h.putRows.mock.calls[1]![0]).toBe('w1')
    expect(h.putRows.mock.calls[1]![1][0]!.prescription.rest_s).toBe(150)
    expect(screen.queryByText('Kunde inte spara.')).toBeNull()
  })

  it('a workout whose rows save is in flight is not re-opened until it landed ("Sparar …")', () => {
    h.mutating = 1
    const view = renderStudio(programOf('sequence', [dayOf('d1', w1)]))
    expect(screen.getByTestId('day-workout-saving').textContent).toBe('Sparar …')
    expect(rowNames()).toEqual([])
    h.mutating = 0
    view.rerender(<MemoryRouter><Harness program={programOf('sequence', [dayOf('d1', w1)])} /></MemoryRouter>)
    expect(rowNames()).toEqual(['Knäböj'])
    // once open, its own saves never unmount it
    h.mutating = 1
    view.rerender(<MemoryRouter><Harness program={programOf('sequence', [dayOf('d1', w1)])} /></MemoryRouter>)
    expect(rowNames()).toEqual(['Knäböj'])
  })

  it('a rest day has no exercises: the Övningar tab is disabled with the reason and Pass shows', () => {
    renderStudio(programOf('sequence', [dayOf('d1', w1), dayOf('d3', null, null, 'Vila')]))
    expect(screen.getByRole('tab', { name: 'Övningar' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.click(screen.getByTestId('outline-day-title-1'))
    expect(screen.getByTestId('day-rest').textContent).toBe('En vilodag har inga övningar.')
    const tab = screen.getByRole('tab', { name: 'Övningar' }) as HTMLButtonElement
    expect(tab.disabled).toBe(true)
    expect(tab.title).toBe('En vilodag har inga övningar.')
    expect(screen.getByRole('tab', { name: 'Pass' }).getAttribute('aria-selected')).toBe('true')
  })

  it('weekly: Duplicera veckan from the outline copies week 1 into week 2 in one days PUT', async () => {
    renderStudio(programOf('weekly', [dayOf('d1', w1, [1, 1]), dayOf('d2', w2, [1, 3])], 2))
    expect(screen.getByTestId('day-place').textContent).toBe('Vecka 1, Måndag')
    fireEvent.click(screen.getByTestId('outline-dup-week-1'))
    await act(async () => { fireEvent.click(within(screen.getByTestId('duplicate-week-sheet')).getByRole('button', { name: 'Duplicera' })) })
    expect(h.putDays).toHaveBeenCalledTimes(1)
    expect(h.putDays.mock.calls[0]![0].map((d) => [d.workout_id, d.week_number, d.weekday])).toEqual([['w1', 1, 1], ['w2', 1, 3], ['w1', 2, 1], ['w2', 2, 3]])
    // week 2 is opened in the outline with its copies
    expect(within(screen.getByTestId('outline-cell-2-3')).getByRole('button', { name: 'Överkropp' })).toBeTruthy()
  })

  it('weekly: Duplicera veckan with Replace removing the selected day selects its copy in that week', async () => {
    renderStudio(programOf('weekly', [dayOf('d1', w1, [1, 1]), dayOf('d2', w2, [1, 3]), dayOf('d3', w1, [2, 3])], 2), '/?day=d3')
    expect(screen.getByTestId('day-place').textContent).toBe('Vecka 2, Onsdag')
    fireEvent.click(screen.getByTestId('outline-dup-week-1'))
    await act(async () => { fireEvent.click(within(screen.getByTestId('duplicate-week-sheet')).getByRole('button', { name: 'Duplicera' })) })
    expect(h.putDays.mock.calls[0]![0].map((d) => [d.workout_id, d.week_number, d.weekday])).toEqual([['w1', 1, 1], ['w2', 1, 3], ['w1', 2, 1], ['w2', 2, 3]])
    expect(screen.getByTestId('day-place').textContent).toBe('Vecka 2, Onsdag')
    expect(screen.getByTestId('day-title').textContent).toBe('Överkropp')
  })

  it('a workout used on two days says so and makes an own copy for this day', async () => {
    const copy = workout('w9', 'Benpass (kopia)', w1.rows)
    h.workouts.w9 = copy
    h.duplicate.mockResolvedValue(copy)
    renderStudio(programOf('sequence', [dayOf('d1', w1), dayOf('d2', w1)]))
    expect(screen.getByTestId('day-shared').textContent).toContain('Passet används på 2 dagar i programmet — ändringar gäller alla.')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Gör en egen kopia för den här dagen' })) })
    expect(h.duplicate).toHaveBeenCalledWith('w1')
    expect(h.putDays.mock.calls.at(-1)![0].map((d) => d.workout_id)).toEqual(['w9', 'w1'])
    expect(screen.getByTestId('day-title').textContent).toBe('Benpass (kopia)')
    expect(screen.queryByTestId('day-shared')).toBeNull()
  })

  it('the own copy is made after the pending edit of the shared workout is saved (it carries the edit)', async () => {
    const order: string[] = []
    const copy = workout('w9', 'Benpass (kopia)', w1.rows)
    h.workouts.w9 = copy
    h.putRows.mockImplementation(async (id, rows) => { order.push(`put:${id}`); return { ...h.workouts[id]!, rows: rows.map((r, position) => ({ id: r.id ?? `n${position}`, position, exercise_id: r.exercise_id, superset_group: null, prescription: r.prescription, exercise: null })) } })
    h.duplicate.mockImplementation(async (id) => { order.push(`duplicate:${id}`); return copy })
    renderStudio(programOf('sequence', [dayOf('d1', w1), dayOf('d2', w1)]))
    fireEvent.change(within(screen.getByTestId('compact-0')).getByLabelText('Vila (s) · Knäböj'), { target: { value: '150' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Gör en egen kopia för den här dagen' })) })
    expect(order.slice(0, 2)).toEqual(['put:w1', 'duplicate:w1'])
    expect(h.putRows.mock.calls[0]![1][0]!.prescription.rest_s).toBe(150)
  })

  it('no own copy while a row of the shared workout is invalid — the row says why', async () => {
    renderStudio(programOf('sequence', [dayOf('d1', w1), dayOf('d2', w1)]))
    fireEvent.change(within(screen.getByTestId('compact-0')).getByLabelText('Antal set · Knäböj'), { target: { value: '' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Gör en egen kopia för den här dagen' })) })
    expect(h.duplicate).not.toHaveBeenCalled()
    expect(screen.getByTestId('day-leave-blocked')).toBeTruthy()
  })

  describe('the Pass tab', () => {
    const pass = () => within(screen.getByTestId('workouts-pane'))
    const outlineTitles = () => screen.getAllByTestId(/^outline-day-title-\d+$/).map((b) => b.getAttribute('title'))

    it('+ Dag targets after the selected day; + on a workout adds it there, selects it and opens Övningar on it', async () => {
      renderStudio(programOf('sequence', [dayOf('d1', w1), dayOf('d2', w2)]))
      fireEvent.click(screen.getByTestId('outline-add-day'))
      expect(screen.getByRole('tab', { name: 'Pass' }).getAttribute('aria-selected')).toBe('true')
      expect(pass().getByTestId('workouts-hint').textContent).toBe('Läggs in efter Dag 1')
      await act(async () => { fireEvent.click(pass().getByRole('button', { name: 'Lägg till Överkropp' })) })
      expect(outlineTitles()).toEqual(['Benpass', 'Överkropp', 'Överkropp'])
      expect(h.putDays.mock.calls.at(-1)![0].map((d) => [d.id, d.workout_id])).toEqual([['d1', 'w1'], [undefined, 'w2'], ['d2', 'w2']])
      expect(screen.getByTestId('day-place').textContent).toBe('Dag 2')
      expect(screen.getByRole('tab', { name: 'Övningar' }).getAttribute('aria-selected')).toBe('true')
    })

    it('Nytt pass creates an empty workout named after the search, then adds it as a day', async () => {
      const fresh = workout('w5', 'Intervaller', [])
      h.create.mockImplementation(async () => { h.workouts.w5 = fresh; return fresh })
      renderStudio(programOf('sequence', [dayOf('d1', w1)]))
      fireEvent.click(screen.getByRole('tab', { name: 'Pass' }))
      fireEvent.change(pass().getByLabelText('Sök bland dina pass'), { target: { value: 'Intervaller' } })
      expect(pass().getByText('Inget pass heter något med ”Intervaller”.')).toBeTruthy()
      await act(async () => { fireEvent.click(pass().getByTestId('workouts-create')) })
      expect(h.create).toHaveBeenCalledWith({ name: 'Intervaller' })
      expect(outlineTitles()).toEqual(['Benpass', 'Intervaller'])
      expect(screen.getByTestId('day-title').textContent).toBe('Intervaller')
      expect(screen.getByTestId('rows-empty')).toBeTruthy()
    })

    it('after + on a workout the cursor is in the library search, so the next exercise is typed straight away', async () => {
      renderStudio(programOf('sequence', [dayOf('d1', w1)]))
      fireEvent.click(screen.getByRole('tab', { name: 'Pass' }))
      await act(async () => { fireEvent.click(pass().getByRole('button', { name: 'Lägg till Överkropp' })) })
      await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))) })
      expect(document.activeElement?.id).toBe('studio-search')
    })

    it('an empty search names the new workout after its place ("Vecka 1 · Onsdag") and puts it in the chosen cell', async () => {
      const fresh = workout('w6', 'Vecka 1 · Onsdag', [])
      h.create.mockImplementation(async () => { h.workouts.w6 = fresh; return fresh })
      renderStudio(programOf('weekly', [dayOf('d1', w1, [1, 1])], 2))
      fireEvent.click(screen.getByRole('button', { name: 'Lägg till i vecka 1, Onsdag' }))
      expect(pass().getByTestId('workouts-hint').textContent).toBe('Läggs in i vecka 1, Onsdag')
      await act(async () => { fireEvent.click(pass().getByTestId('workouts-create')) })
      expect(h.create).toHaveBeenCalledWith({ name: 'Vecka 1 · Onsdag' })
      expect(h.putDays.mock.calls.at(-1)![0].map((d) => [d.workout_id, d.week_number, d.weekday])).toEqual([['w1', 1, 1], ['w6', 1, 3]])
      expect(screen.getByTestId('day-place').textContent).toBe('Vecka 1, Onsdag')
    })

    it('Byt pass replaces the day\'s workout reference (same day, no new day)', async () => {
      renderStudio(programOf('sequence', [dayOf('d1', w1), dayOf('d2', w2)]))
      fireEvent.click(screen.getByRole('button', { name: 'Byt pass' }))
      expect(pass().getByTestId('workouts-hint').textContent).toBe('Byter passet för Dag 1')
      expect(pass().queryByTestId('workouts-rest')).toBeNull()
      await act(async () => { fireEvent.click(pass().getByRole('button', { name: 'Lägg till Överkropp' })) })
      expect(h.putDays.mock.calls.at(-1)![0].map((d) => [d.id, d.workout_id])).toEqual([['d1', 'w2'], ['d2', 'w2']])
      expect(screen.getByTestId('day-title').textContent).toBe('Överkropp')
    })
  })
})

describe('below lg the phone program editor is unchanged', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); unmockViewport() })
  const p = programOf('sequence', [dayOf('d1', workout('w1', 'Benpass', []))])

  it('without matchMedia (phone) there is no studio', () => {
    render(<MemoryRouter><EditLoaded program={p} /></MemoryRouter>)
    expect(screen.queryByTestId('studio')).toBeNull()
    expect(screen.getByTestId('program-days')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Om programmet' })).toBeTruthy()
  })

  it('at 1023 px it is the phone editor; at 1024 px the studio', () => {
    mockViewport(1023)
    const view = render(<MemoryRouter><EditLoaded program={p} /></MemoryRouter>)
    expect(screen.queryByTestId('studio')).toBeNull()
    view.unmount()
    mockViewport(1024)
    render(<MemoryRouter><EditLoaded program={p} /></MemoryRouter>)
    expect(screen.getByTestId('studio')).toBeTruthy()
    unmockViewport()
  })
})
