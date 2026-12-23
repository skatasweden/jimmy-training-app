import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from '../../locales'
import type { Program, ProgramDay, ProgramDayInput } from '@/hooks/usePrograms'
import type { Prescription, Workout, WorkoutRow, WorkoutRowInput } from '@/hooks/useWorkouts'

/**
 * The workout and program editors against a small server that answers the way the real one does
 * where saving is concerned: ids are given by the server, weekly days come back sorted by week and
 * weekday, an id that is unknown or sent twice is refused.
 */
interface Call { method: string; path: string; body: Record<string, unknown> }
const server = {
  workouts: {} as Record<string, Workout>,
  programs: {} as Record<string, Program>,
  calls: [] as Call[],
  /** Holds the answers of writes / of the next read back until `release()`; what they say is what was true when they were asked. */
  hold: null as null | (() => boolean),
  holdRead: false,
  waiting: [] as Array<() => void>,
  refuse: null as null | ((c: Call) => { error: string; message?: string } | null),
}
let ids = 0
const newId = () => `id-${++ids}`
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T

vi.mock('@/lib/api-client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/api-client')>()
  return {
    ...mod,
    apiJson: async (path: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET'
      const [, , kind, , id, part] = path.split('?')[0]!.split('/')
      if (method === 'GET') {
        if (kind === 'names') return { workouts: {}, programs: {}, days: {} }
        if (kind === 'workouts' && id) {
          const read = clone(server.workouts[id])
          if (server.holdRead) { server.holdRead = false; await new Promise<void>((r) => server.waiting.push(r)) }
          return read
        }
        if (kind === 'workouts') return Object.values(server.workouts).map((w) => ({ ...clone(w), exercise_count: w.rows.length }))
        if (kind === 'programs' && id) return clone(server.programs[id])
        return []
      }
      const call: Call = { method, path, body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} }
      server.calls.push(call)
      const refused = server.refuse?.(call)
      if (refused) throw new mod.ApiError(400, refused.error, refused)
      let answer: unknown
      if (kind === 'workouts' && part === 'rows') answer = putRows(id!, call.body.rows as WorkoutRowInput[], mod.ApiError)
      else if (kind === 'programs' && part === 'days') answer = putDays(id!, call.body.days as ProgramDayInput[], mod.ApiError)
      else if (method === 'PATCH') answer = Object.assign(kind === 'workouts' ? server.workouts[id!]! : server.programs[id!]!, call.body)
      answer = clone(answer)
      if (server.hold?.()) await new Promise<void>((r) => server.waiting.push(r))
      return answer
    },
  }
})
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Mitt' }, role: 'owner' }) }))

import { ProgramEditorPage } from './programs/ProgramEditorPage'
import { WorkoutEditorPage } from './workouts/WorkoutEditorPage'

type Refuse = new (status: number, code: string) => Error
function checkIds(sent: Array<{ id?: string }>, stored: Array<{ id: string }>, code: string, Err: Refuse) {
  const known = new Set(stored.map((x) => x.id))
  const got = sent.flatMap((x) => (x.id ? [x.id] : []))
  if (new Set(got).size !== got.length || got.some((x) => !known.has(x))) throw new Err(400, code)
}
function putRows(id: string, rows: WorkoutRowInput[], Err: Refuse) {
  const w = server.workouts[id]!
  checkIds(rows, w.rows, 'invalid_row_id', Err)
  w.rows = rows.map((r, position) => row(r.id ?? newId(), r.exercise_id, r.prescription, position, r.superset_group ?? null))
  return w
}
function putDays(id: string, days: ProgramDayInput[], Err: Refuse) {
  const p = server.programs[id]!
  checkIds(days, p.days, 'invalid_day_id', Err)
  p.days = days
    .map((d, i) => day(d.id ?? newId(), d.workout_id, d.week_number ?? null, d.weekday ?? null, d.label ?? null, p.schedule_mode === 'sequence' ? i + 1 : null))
    .sort((a, b) => (a.week_number ?? 0) - (b.week_number ?? 0) || (a.weekday ?? 0) - (b.weekday ?? 0))
  return p
}

const kg = (reps: number, value: number): Prescription => ({ sets: [{ reps, load: { kind: 'kg', value } }], rest_s: 60 })
const row = (id: string, exercise_id: string, prescription: Prescription, position = 0, superset_group: string | null = null): WorkoutRow => ({
  id, position, exercise_id, superset_group, prescription, exercise: { id: exercise_id, name: exercise_id, load_type: 'weight', movement_pattern: 'squat', deleted: false },
})
const day = (id: string, workout_id: string | null, week_number: number | null, weekday: number | null, label: string | null = null, sequence_index: number | null = null): ProgramDay => ({
  id, workout_id, sequence_index, week_number, weekday, slot: 1, label, notes: null, is_optional: false, translations: {},
  workout: workout_id ? { id: workout_id, name: server.workouts[workout_id]?.name ?? workout_id, est_duration_min: null, exercise_count: 1, deleted: workout_id === 'gone', cover_url: null } : null,
})
function addWorkout(id: string, name: string, rows: WorkoutRow[]) {
  server.workouts[id] = { id, org_id: 'o1', slug: id, name, description: null, translations: {}, est_duration_min: null, tags: [], cover: null, cover_url: null, rows, blocks: {}, coach: {} as Workout['coach'], created_by: null, created_at: '', updated_at: '' }
}
function addProgram(mode: 'weekly' | 'sequence', days: ProgramDay[]) {
  server.programs.p1 = { id: 'p1', org_id: 'o1', slug: 'p1', name: 'Grund', description: null, translations: {}, category: null, schedule_mode: mode, length_weeks: mode === 'weekly' ? 2 : null, is_template: false, visibility: 'private', source_program_id: null, cover: null, cover_url: null, days, created_by: null, created_at: '', updated_at: '' }
}

let qc: QueryClient
const settle = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
async function open(path: string) {
  const page = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/o/o1${path}`]}>
        <Routes>
          <Route path="/o/:orgId/train/build/programs/:programId" element={<ProgramEditorPage />} />
          <Route path="/o/:orgId/train/build/workouts/:workoutId" element={<WorkoutEditorPage />} />
          <Route path="*" element={<p>annan sida</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  await settle()
  return page
}
const release = async () => { server.hold = null; server.waiting.splice(0).forEach((r) => r()); await settle() }
/** The app is shown again (the phone unlocked, the tab in front). */
const showAgain = async () => { act(() => { window.dispatchEvent(new Event('visibilitychange')) }); await settle() }
/** The window is clicked into again; the page was in view all along, beside another window. */
const clickBackIn = async () => { act(() => { window.dispatchEvent(new Event('focus')) }); await settle() }
const type = (el: Element, value: string) => fireEvent.change(el, { target: { value } })
const leave = async (el: Element) => { fireEvent.blur(el); await settle() }
const puts = () => server.calls.filter((c) => c.method === 'PUT')

beforeEach(async () => {
  await i18n.changeLanguage('sv')
  Object.assign(server, { workouts: {}, programs: {}, calls: [], hold: null, holdRead: false, waiting: [], refuse: null })
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } })
  addWorkout('w1', 'Alfa', [row('r1', 'Knäböj', kg(8, 80))])
  addWorkout('w2', 'Beta', [])
})

describe('the program editor', () => {
  const cell = (week: number, weekday: number) => within(screen.getByTestId(`cell-${week}-${weekday}`))
  const days = () => server.programs.p1!.days.map((d) => `${d.weekday} ${d.workout?.name ?? d.label}`)
  async function add(week: number, weekday: number, workout: string) {
    fireEvent.click(cell(week, weekday).getAllByRole('button').at(-1)!)
    await settle()
    fireEvent.click(within(screen.getByTestId('workout-picker')).getByText(workout))
    await settle()
  }

  it('weekly: a day added between two others keeps its own id, so the next save works and removing one day removes one', async () => {
    addProgram('weekly', [day('mon', 'w1', 1, 1), day('fri', 'w1', 1, 5)])
    await open('/train/build/programs/p1')
    await add(1, 3, 'Beta')
    expect(days()).toEqual(['1 Alfa', '3 Beta', '5 Alfa'])
    // the id the server gave is taken quietly: leaving a field does not write the days again
    await leave(screen.getByLabelText('Namn'))
    expect(puts()).toHaveLength(1)

    fireEvent.click(cell(1, 3).getByRole('button', { name: 'Beta' }))
    const label = within(screen.getByTestId('day-editor')).getByLabelText('Rubrik')
    type(label, 'Lugnt')
    await leave(label)
    expect(server.programs.p1!.days.map((d) => [d.weekday, d.id, d.label])).toEqual([[1, 'mon', null], [3, expect.stringMatching(/^id-/), 'Lugnt'], [5, 'fri', null]])
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Klar' }))

    fireEvent.click(cell(1, 5).getByRole('button', { name: 'Alfa' }))
    fireEvent.click(within(screen.getByTestId('day-editor')).getByRole('button', { name: 'Ta bort dagen' }))
    await settle()
    expect(days()).toEqual(['1 Alfa', '3 Beta'])
    expect(cell(1, 3).getByRole('button', { name: 'Lugnt' })).toBeTruthy()
    expect(screen.getByText('Sparad ✓')).toBeTruthy()
  })

  it('a day added while the previous save runs does not get the other day\'s id', async () => {
    addProgram('weekly', [day('mon', 'w1', 1, 1)])
    await open('/train/build/programs/p1')
    server.hold = () => true
    await add(1, 5, 'Beta')
    await add(1, 3, 'Alfa')
    await release()
    expect(days()).toEqual(['1 Alfa', '3 Alfa', '5 Beta'])
    expect(puts().at(-1)!.body.days).toEqual([
      expect.objectContaining({ id: 'mon', weekday: 1 }),
      expect.objectContaining({ id: expect.any(String), weekday: 5 }),
      expect.not.objectContaining({ id: expect.anything() }),
    ])
    expect(screen.getByText('Sparad ✓')).toBeTruthy()
  })

  it('the sheet of a new rest day stays open when its save returns, and when a change from somewhere else arrives', async () => {
    addProgram('weekly', [])
    await open('/train/build/programs/p1')
    server.hold = () => true
    fireEvent.click(cell(1, 3).getAllByRole('button').at(-1)!)
    await settle()
    fireEvent.click(within(screen.getByTestId('workout-picker')).getByRole('button', { name: 'Lägg till vilodag' }))
    expect(screen.getByTestId('day-editor')).toBeTruthy()
    await release()
    expect(screen.getByTestId('day-editor')).toBeTruthy()
    server.programs.p1!.days[0]!.label = 'Promenad'
    await showAgain()
    expect((within(screen.getByTestId('day-editor')).getByLabelText('Rubrik') as HTMLInputElement).value).toBe('Promenad')
  })

  it('days and a name changed somewhere else show when the app is shown again, and the next edit keeps them', async () => {
    addProgram('sequence', [day('d1', 'w1', null, null, null, 1)])
    await open('/train/build/programs/p1')
    server.programs.p1!.days = [day('d2', 'w2', null, null, null, 1), day('d3', 'w1', null, null, null, 2)]
    server.programs.p1!.name = 'Grund 2'
    await showAgain()
    expect(screen.getAllByTestId(/^day-title-/).map((x) => x.textContent)).toEqual(['Beta', 'Alfa'])
    expect((screen.getByLabelText('Namn') as HTMLInputElement).value).toBe('Grund 2')
    expect(server.calls).toHaveLength(0)

    fireEvent.click(screen.getByText('Beta'))
    const label = within(screen.getByTestId('day-sheet')).getByLabelText('Rubrik')
    type(label, 'Tungt')
    await leave(label)
    expect(server.programs.p1!.days.map((d) => [d.id, d.label])).toEqual([['d2', 'Tungt'], ['d3', null]])
  })

  it('a day changed while the page stood beside another window shows when the window is clicked into, and the next edit keeps it', async () => {
    addProgram('sequence', [day('d1', 'w1', null, null, null, 1), day('d2', 'w2', null, null, null, 2)])
    await open('/train/build/programs/p1')
    server.programs.p1!.days[0]!.label = 'Tungt'
    await clickBackIn()
    fireEvent.click(screen.getByText('Beta'))
    const label = within(screen.getByTestId('day-sheet')).getByLabelText('Rubrik')
    type(label, 'Lugnt')
    await leave(label)
    expect(server.programs.p1!.days.map((d) => [d.id, d.label])).toEqual([['d1', 'Tungt'], ['d2', 'Lugnt']])
  })

  it('days replaced somewhere else while the editor is open: the save is refused, the new days are shown and the page says so', async () => {
    addProgram('sequence', [day('d1', 'w1', null, null, null, 1)])
    await open('/train/build/programs/p1')
    server.programs.p1!.days = [day('d2', 'w2', null, null, null, 1)]
    fireEvent.click(screen.getByText('Alfa'))
    const label = within(screen.getByTestId('day-sheet')).getByLabelText('Rubrik')
    type(label, 'Tungt')
    await leave(label)
    expect(screen.getAllByTestId(/^day-title-/).map((x) => x.textContent)).toEqual(['Beta'])
    expect(screen.getByRole('alert').textContent).toBe('Programmet har ändrats någon annanstans. Du ser den nya versionen. Din senaste ändring sparades inte.')
    expect(screen.getByText('Sparad ✓')).toBeTruthy()
  })

  it('a day whose workout is deleted is sent back as it is, says why it cannot be started, and other days can be added', async () => {
    addProgram('sequence', [day('d1', 'gone', null, null, null, 1)])
    await open('/train/build/programs/p1')
    fireEvent.click(screen.getAllByRole('button', { name: 'Lägg till pass' })[0]!)
    await settle()
    fireEvent.click(within(screen.getByTestId('workout-picker')).getByText('Alfa'))
    await settle()
    expect(puts()[0]!.body.days).toEqual([expect.objectContaining({ id: 'd1', workout_id: 'gone' }), expect.objectContaining({ workout_id: 'w1' })])
    expect(screen.getByText('Sparad ✓')).toBeTruthy()
    fireEvent.click(screen.getByText('gone'))
    expect(within(screen.getByTestId('day-sheet')).getByText('Passet är borttaget, så dagen går inte att starta.')).toBeTruthy()
  })

  it('a workout the server no longer has: the page says what stops the save', async () => {
    addProgram('sequence', [])
    server.refuse = (c) => (c.path.endsWith('/days') ? { error: 'invalid_workout' } : null)
    await open('/train/build/programs/p1')
    fireEvent.click(screen.getAllByRole('button', { name: 'Lägg till pass' })[0]!)
    await settle()
    fireEvent.click(within(screen.getByTestId('workout-picker')).getByText('Alfa'))
    await settle()
    expect(screen.getByText('Ett pass i programmet finns inte längre. Ta bort den dagen.')).toBeTruthy()
  })
})

describe('the workout editor', () => {
  const summaries = () => screen.getAllByTestId(/^row-summary-/).map((x) => x.textContent)
  const openRow = (i: number) => fireEvent.click(screen.getByTestId(`row-open-${i}`))
  const field = (label: string) => within(screen.getByTestId('row-sheet')).getByLabelText(label)

  it('reopened after somebody else changed it: the new rows show, and the next edit is made on them', async () => {
    const first = await open('/train/build/workouts/w1')
    first.unmount()
    server.workouts.w1!.rows = [row('r1', 'Knäböj', kg(3, 110)), row('r2', 'Marklyft', kg(5, 100), 1)]
    await open('/train/build/workouts/w1')
    expect(summaries()).toEqual([expect.stringContaining('110 kg'), expect.stringContaining('100 kg')])
    openRow(1)
    type(field('Reps'), '6')
    await leave(field('Reps'))
    expect(server.workouts.w1!.rows.map((r) => [r.id, r.prescription.sets[0]!.reps, r.prescription.sets[0]!.load.value])).toEqual([['r1', 3, 110], ['r2', 6, 100]])
  })

  it('a row changed while the page stood beside another window shows when the window is clicked into, and the next edit keeps it', async () => {
    addWorkout('w1', 'Alfa', [row('r1', 'Knäböj', kg(8, 80)), row('r2', 'Marklyft', kg(5, 100), 1)])
    await open('/train/build/workouts/w1')
    server.workouts.w1!.rows[0] = row('r1', 'Knäböj', kg(3, 110))
    await clickBackIn()
    expect(summaries()[0]).toContain('110 kg')
    openRow(1)
    type(field('Reps'), '6')
    // unsaved here: a read does not replace it
    await clickBackIn()
    expect((field('Reps') as HTMLInputElement).value).toBe('6')
    await leave(field('Reps'))
    expect(server.workouts.w1!.rows.map((r) => [r.id, r.prescription.sets[0]!.reps, r.prescription.sets[0]!.load.value])).toEqual([['r1', 3, 110], ['r2', 6, 100]])
  })

  it('what is being edited is never replaced by a read', async () => {
    await open('/train/build/workouts/w1')
    openRow(0)
    type(field('Reps'), '9')
    type(screen.getByLabelText('Namn'), 'Mitt namn')
    server.workouts.w1!.name = 'Annat namn'
    server.workouts.w1!.rows = [row('r1', 'Knäböj', kg(3, 110))]
    // read without the exit flush of a hidden page
    await act(async () => { await qc.invalidateQueries() })
    await settle()
    expect((field('Reps') as HTMLInputElement).value).toBe('9')
    expect((screen.getByLabelText('Namn') as HTMLInputElement).value).toBe('Mitt namn')
  })

  it('the answer to an own save never rewrites what was typed', async () => {
    await open('/train/build/workouts/w1')
    openRow(0)
    type(field('kg'), '82,')
    await leave(field('kg'))
    expect(server.workouts.w1!.rows[0]!.prescription.sets[0]!.load.value).toBe(82)
    expect((field('kg') as HTMLInputElement).value).toBe('82,')
  })

  it('an open sheet stays open when a change from somewhere else arrives', async () => {
    await open('/train/build/workouts/w1')
    openRow(0)
    server.workouts.w1!.rows = [row('r1', 'Knäböj', kg(3, 110))]
    await showAgain()
    expect((field('Reps') as HTMLInputElement).value).toBe('3')
  })

  it('a name and a row saved at the same time: an answer that is older for the other half does not undo it', async () => {
    addWorkout('w1', 'Alfa', [row('r1', 'Knäböj', kg(8, 80)), row('r2', 'Marklyft', kg(5, 100), 1)])
    await open('/train/build/workouts/w1')
    server.hold = () => server.calls.length === 1 // the name's answer is slow, and carries the rows as they were
    type(screen.getByLabelText('Namn'), 'Nytt namn')
    await leave(screen.getByLabelText('Namn'))
    openRow(0)
    fireEvent.click(within(screen.getByTestId('row-sheet')).getByRole('button', { name: 'Ta bort raden' }))
    await settle()
    expect(screen.getAllByTestId(/^row-open-/)).toHaveLength(1)
    await release()
    expect(screen.getAllByTestId(/^row-open-/)).toHaveLength(1)
    expect((screen.getByLabelText('Namn') as HTMLInputElement).value).toBe('Nytt namn')
  })

  it('a read that was asked for before a save and answers after it does not bring the old rows back', async () => {
    addWorkout('w1', 'Alfa', [row('r1', 'Knäböj', kg(8, 80)), row('r2', 'Marklyft', kg(5, 100), 1)])
    await open('/train/build/workouts/w1')
    server.holdRead = true
    await showAgain()
    openRow(0)
    fireEvent.click(within(screen.getByTestId('row-sheet')).getByRole('button', { name: 'Ta bort raden' }))
    await settle()
    await release()
    expect(screen.getAllByTestId(/^row-open-/)).toHaveLength(1)
    expect(qc.getQueryData<Workout>(['org', 'o1', 'workouts', 'one', 'w1'])!.rows).toHaveLength(1)
  })

  it('rows replaced somewhere else while the editor is open: the new ones are shown and the page says so', async () => {
    await open('/train/build/workouts/w1')
    server.workouts.w1!.rows = [row('r9', 'Marklyft', kg(3, 110))]
    openRow(0)
    type(field('Reps'), '9')
    await leave(field('Reps'))
    expect(summaries()).toEqual([expect.stringContaining('110 kg')])
    expect(screen.getByRole('alert').textContent).toBe('Passet har ändrats någon annanstans. Du ser den nya versionen. Din senaste ändring sparades inte.')
    // and the editor works again
    openRow(0)
    type(field('Reps'), '4')
    await leave(field('Reps'))
    expect(server.workouts.w1!.rows.map((r) => [r.id, r.prescription.sets[0]!.reps])).toEqual([['r9', 4]])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a value the server refuses: the page names the field that stops the save', async () => {
    server.refuse = (c) => (c.path.endsWith('/rows') ? { error: 'invalid_rest', message: 'rows[0].prescription.rest_s: whole seconds, 0–1800.' } : null)
    await open('/train/build/workouts/w1')
    openRow(0)
    type(field('Reps'), '9')
    await leave(field('Reps'))
    expect(screen.getByText(`Passet sparas inte förrän det här är rätt: Knäböj, ${i18n.t('workouts:rows.rest')}`)).toBeTruthy()
    server.refuse = null
    fireEvent.click(screen.getByRole('button', { name: 'Försök igen' }))
    await settle()
    expect(screen.queryByText(/Passet sparas inte/)).toBeNull()
    expect(screen.getByText('Sparad ✓')).toBeTruthy()
    server.refuse = (c) => (c.method === 'PATCH' ? { error: 'invalid_tags' } : null)
    type(screen.getByLabelText('Taggar'), 'x'.repeat(41))
    await leave(screen.getByLabelText('Taggar'))
    expect(screen.getByText('Passet sparas inte förrän det här är rätt: Taggar')).toBeTruthy()
  })

  it('a value the page itself stops is named at the top, with its exercise', async () => {
    await open('/train/build/workouts/w1')
    openRow(0)
    type(field('Reps'), '')
    await leave(field('Reps'))
    expect(puts()).toHaveLength(0)
    expect(screen.getByText('Knäböj: Varje set behöver ett mål (reps, tid eller distans).')).toBeTruthy()
  })

  it('the clock of a block that is gone does not come back around two exercises joined later', async () => {
    addWorkout('w1', 'Alfa', [row('r1', 'Knäböj', kg(8, 80), 0, 'A'), row('r2', 'Marklyft', kg(5, 100), 1), row('r3', 'Rodd', kg(5, 60), 2)])
    server.workouts.w1!.blocks = { A: { format: 'amrap', duration_s: 720 } }
    await open('/train/build/workouts/w1')
    openRow(0)
    fireEvent.click(within(screen.getByTestId('row-sheet')).getByRole('button', { name: 'Ta bort raden' }))
    await settle()
    fireEvent.click(screen.getByTestId('row-join-0'))
    await settle()
    const sent = puts().at(-1)!.body
    expect(sent.blocks).toEqual({})
    const [first, second] = (sent.rows as WorkoutRowInput[]).map((r) => r.superset_group)
    expect(first).toBeTruthy()
    expect(second).toBe(first)
    expect(screen.queryByTestId(/^block-line-/)).toBeNull()
  })

  it('the question before a delete says what happens in a program', async () => {
    await open('/train/build/workouts/w1')
    fireEvent.click(screen.getByTestId('editor-menu'))
    fireEvent.click(screen.getByRole('button', { name: 'Ta bort' }))
    expect(screen.getByText(/Ligger passet i ett program blir dagen kvar, men den går inte att starta\./)).toBeTruthy()
  })
})
