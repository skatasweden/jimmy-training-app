import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { Exercise } from '@/hooks/useExercises'
import type { Workout, WorkoutRow, WorkoutRowInput } from '@/hooks/useWorkouts'
import { mockViewport, unmockViewport } from '@/test/viewport'

const ex = (id: string, name: string, equipment: Exercise['equipment'] = ['barbell']): Exercise => ({
  id, org_id: null, slug: id, name, name_en: null, translations: {}, description: null, movement_pattern: 'squat', primary_muscles: [], secondary_muscles: [],
  equipment, load_type: 'weight', video_url: null, media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '',
})

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Mitt' }, role: 'owner' }) }))

const { putRows, idle, library } = vi.hoisted(() => ({
  putRows: vi.fn<(rows: WorkoutRowInput[]) => Promise<unknown>>(),
  idle: () => ({ mutateAsync: () => Promise.resolve(), isPending: false }),
  library: [] as Exercise[],
}))
vi.mock('@/hooks/useWorkouts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useWorkouts')>()
  return {
    ...mod,
    useUpdateWorkout: idle,
    useReplaceWorkoutRows: () => ({ mutateAsync: putRows, isPending: false }),
    useDeleteWorkout: idle,
    useDuplicateWorkout: idle,
    useUploadWorkoutCover: idle,
    useRemoveWorkoutCover: idle,
  }
})
vi.mock('@/hooks/useExercises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExercises')>()
  return {
    ...mod,
    useExercises: () => ({ data: library, isLoading: false, isError: false }),
    useExerciseImages: () => ({ data: {} }),
    useExerciseMediaUrls: () => ({ data: undefined }),
    useCreateExercise: () => ({ mutateAsync: vi.fn(), isPending: false }),
  }
})

import { EditLoaded } from '../workouts/WorkoutEditorPage'

const row = (id: string, name: string, position: number): WorkoutRow => ({
  id, position, exercise_id: `e-${id}`, superset_group: null,
  prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }], rest_s: 90 },
  exercise: { id: `e-${id}`, name, load_type: 'weight', movement_pattern: 'squat', deleted: false },
})
const base: Workout = {
  id: 'w1', org_id: 'o1', slug: 'w', name: 'Benpass', description: null, est_duration_min: null, tags: [], cover: null, cover_url: null,
  rows: [row('r1', 'Knäböj', 0), row('r2', 'Rodd', 1), row('r3', 'Bänkpress', 2)],
  coach: {
    steps: [],
    totals: { steps: 3, timed_steps: 0, work_s: 0, rest_s: 270, estimated_s: 600 },
    warnings: [{ code: 'rest_missing', position: 1, exercise: 'Rodd', message: 'No rest is prescribed…' }],
  },
  created_by: null, created_at: '', updated_at: '',
}

const names = () => screen.getAllByTestId(/^row-name-\d+$/).map((b) => b.textContent)
function renderEditor(w: Workout = base) {
  return render(<MemoryRouter><EditLoaded workout={w} /></MemoryRouter>)
}

describe('the workout studio (≥ lg)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    library.splice(0, library.length, ex('e-r1', 'Knäböj'), ex('e-r2', 'Rodd', ['rower']), ex('e-r3', 'Bänkpress'), ex('x1', 'Utfall', ['dumbbell']))
    putRows.mockReset()
    putRows.mockImplementation(async (rows) => ({ ...base, rows: rows.map((r, position) => ({ id: r.id ?? `n${position}`, position, exercise_id: r.exercise_id, superset_group: r.superset_group ?? null, prescription: r.prescription, exercise: null })) }))
    mockViewport(1300)
  })
  afterEach(() => { unmockViewport(); vi.useRealTimers() })

  it('renders the three panes: outline, rows, library', () => {
    renderEditor()
    expect(screen.getByTestId('studio')).toBeTruthy()
    expect(within(screen.getByTestId('studio-left')).getByTestId('workout-outline')).toBeTruthy()
    expect(names()).toEqual(['Knäböj', 'Rodd', 'Bänkpress'])
    expect(within(screen.getByTestId('studio-right')).getByTestId('library-pane')).toBeTruthy()
    expect((screen.getByLabelText('Namn', { selector: '#studio-name' }) as HTMLInputElement).value).toBe('Benpass')
    expect(within(screen.getByTestId('outline-equipment')).getAllByText(/Skivstång|Roddmaskin/).length).toBe(2)
  })

  it('+ adds after the selected row with exactly ONE rows PUT; typing saves nothing within 2 s', async () => {
    vi.useFakeTimers()
    renderEditor()
    fireEvent.click(screen.getByTestId('row-name-0'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Lägg till Utfall' })) })
    expect(names()).toEqual(['Knäböj', 'Utfall', 'Rodd', 'Bänkpress'])
    expect(putRows).toHaveBeenCalledTimes(1)
    expect(putRows.mock.calls[0]![0].map((r) => r.exercise_id)).toEqual(['e-r1', 'x1', 'e-r2', 'e-r3'])

    fireEvent.change(within(screen.getByTestId('compact-0')).getByLabelText('Vila (s) · Knäböj'), { target: { value: '150' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(1900) })
    expect(putRows).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(200) })
    expect(putRows).toHaveBeenCalledTimes(2)
  })

  it('a coach warning reads in Swedish and opens its row on the rest field', () => {
    renderEditor()
    const warning = screen.getByTestId('outline-warning')
    expect(warning.textContent).toBe('Rodd — ingen vila efter övningen, så klockan räknar uppåt.')
    fireEvent.click(warning)
    expect(screen.getByTestId('studio-row-1').dataset.selected).toBe('true')
    expect(screen.getByTestId('row-expanded-1')).toBeTruthy()
    expect(document.activeElement?.id).toBe('row-r2-rest')
  })

  it('"/" opens the library search unless you are typing', async () => {
    renderEditor()
    const nameInput = screen.getByLabelText('Namn', { selector: '#studio-name' })
    nameInput.focus()
    fireEvent.keyDown(nameInput, { key: '/' })
    await new Promise((r) => setTimeout(r, 30))
    expect(document.activeElement).toBe(nameInput)
    fireEvent.keyDown(document.body, { key: '/' })
    await waitFor(() => expect(document.activeElement?.id).toBe('studio-search'))
  })

  it('Om passet is the middle\'s second view', () => {
    renderEditor()
    fireEvent.click(screen.getByRole('tab', { name: 'Om passet' }))
    expect(screen.queryByTestId('rows-pane')).toBeNull()
    expect(screen.getByLabelText('Beskrivning')).toBeTruthy()
  })
})

describe('below lg the phone editor is unchanged', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); unmockViewport() })

  it('without matchMedia (phone) there is no studio', () => {
    renderEditor()
    expect(screen.queryByTestId('studio')).toBeNull()
    expect(screen.getByTestId('editor-menu')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Om passet' })).toBeTruthy()
  })

  it('at 1023 px it is still the phone editor', () => {
    mockViewport(1023)
    renderEditor()
    expect(screen.queryByTestId('studio')).toBeNull()
    unmockViewport()
  })
})
