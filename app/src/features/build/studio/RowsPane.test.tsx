import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useState } from 'react'
import i18n from '../../../locales'
import { draftFromRow, rowFromDraft, type RowDraft } from '@/lib/prescription'
import type { Exercise } from '@/hooks/useExercises'
import type { Workout, WorkoutRow } from '@/hooks/useWorkouts'
import { mockViewport, unmockViewport } from '@/test/viewport'
import type { WorkoutEditor } from '../workouts/useWorkoutEditor'

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Mitt' }, role: 'owner' }) }))
vi.mock('@/hooks/useExercises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExercises')>()
  return { ...mod, useExerciseImages: () => ({ data: {} }) }
})

import { RowsPane } from './RowsPane'
import { StudioScope, useStudio, type ActiveEditor } from './StudioContext'

const row = (id: string, name: string, group: string | null = null, prescription?: WorkoutRow['prescription']): WorkoutRow => ({
  id, position: 0, exercise_id: `e-${id}`, superset_group: group,
  prescription: prescription ?? { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 80 } }], rest_s: 90 },
  exercise: { id: `e-${id}`, name, load_type: 'weight', movement_pattern: 'squat', deleted: false },
})
const workout = (rows: WorkoutRow[]): Workout => ({
  id: 'w1', org_id: 'o1', slug: 'w', name: 'Benpass', description: null, est_duration_min: null, tags: [], cover: null, cover_url: null,
  rows: rows.map((r, position) => ({ ...r, position })),
  coach: { steps: [], totals: { steps: 0, timed_steps: 0, work_s: 0, rest_s: 0, estimated_s: 0 }, warnings: [] },
  created_by: null, created_at: '', updated_at: '',
})
const exercise = (id: string, name: string): Exercise => ({ id, org_id: null, slug: id, name, name_en: null, translations: {}, description: null, movement_pattern: 'squat', primary_muscles: [], secondary_muscles: [], equipment: [], load_type: 'weight', video_url: null, media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '' })

const calls: Array<{ drafts: RowDraft[]; structural: boolean }> = []
let active: ActiveEditor | null = null
function Probe() { active = useStudio().activeEditor; return null }

/** Owns the drafts like useWorkoutEditor does; records every onDrafts call. */
function Harness({ rows }: { rows: WorkoutRow[] }) {
  const w = workout(rows)
  const [drafts, setDrafts] = useState(() => w.rows.map(draftFromRow))
  const editor = {
    workout: w, values: {} as WorkoutEditor['values'], drafts, error: null, rowErrors: {}, status: 'saved',
    onValues: () => {}, onDrafts: (next: RowDraft[], opts?: { structural?: boolean }) => { calls.push({ drafts: next, structural: !!opts?.structural }); setDrafts(next) },
    flushAll: async () => 'saved' as const, onDelete: async () => true, onDuplicate: async () => {}, actionError: null, deleting: false, duplicating: false,
    cover: { busy: false, upload: async () => {}, remove: async () => {} },
  } satisfies WorkoutEditor
  return (
    <MemoryRouter>
      <StudioScope>
        <Probe />
        <RowsPane editor={editor} workout={w} exerciseHref={(id) => `/o/o1/train/build/exercises/${id}`} linkState={{ from: { label: 'Benpass', to: '/train/build/workouts/w1' } }} />
      </StudioScope>
    </MemoryRouter>
  )
}

const names = () => screen.getAllByTestId(/^row-name-\d+$/).map((b) => b.textContent)
const latest = () => calls.at(-1)!
const nameButton = (i: number) => screen.getByTestId(`row-name-${i}`)
const three = () => [row('r1', 'Knäböj'), row('r2', 'Rodd'), row('r3', 'Bänkpress')]

describe('RowsPane (the studio middle)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); calls.length = 0; active = null; mockViewport(1300) })
  afterEach(() => unmockViewport())

  it('the compact line edits the numbers in place; typing is never structural', () => {
    render(<Harness rows={three()} />)
    const line = within(screen.getByTestId('compact-0'))
    expect((line.getByLabelText('Antal set · Knäböj') as HTMLInputElement).value).toBe('2')
    fireEvent.change(line.getByLabelText('Reps · Knäböj'), { target: { value: '8' } })
    fireEvent.change(line.getByLabelText('kg · Knäböj'), { target: { value: '85' } })
    fireEvent.change(line.getByLabelText('Vila (s) · Knäböj'), { target: { value: '120' } })
    fireEvent.change(line.getByLabelText('Antal set · Knäböj'), { target: { value: '4' } })
    expect(calls.every((c) => c.structural === false)).toBe(true)
    expect(rowFromDraft(latest().drafts[0]!).prescription).toEqual({ sets: [1, 2, 3, 4].map(() => ({ reps: 8, load: { kind: 'kg', value: 85 } })), rest_s: 120 })
  })

  it('+ from the library adds after the selected row and selects the new one, so the next + lands after it', () => {
    render(<Harness rows={three()} />)
    fireEvent.click(nameButton(0))
    expect(active!.anchorName).toBe('Knäböj')
    act(() => active!.insert(exercise('x1', 'Frontböj')))
    expect(names()).toEqual(['Knäböj', 'Frontböj', 'Rodd', 'Bänkpress'])
    expect(latest().structural).toBe(true)
    expect(screen.getByTestId('studio-row-1').dataset.selected).toBe('true')
    expect(active!.anchorName).toBe('Frontböj')
    act(() => active!.insert(exercise('x2', 'Utfall')))
    expect(names()).toEqual(['Knäböj', 'Frontböj', 'Utfall', 'Rodd', 'Bänkpress'])
    expect(active!.exerciseIds.has('x2')).toBe(true)
    // nothing selected: at the end
    fireEvent.click(screen.getByRole('button', { name: 'Avmarkera' }))
    expect(active!.anchorName).toBeNull()
    act(() => active!.insert(exercise('x3', 'Plankan')))
    expect(names().at(-1)).toBe('Plankan')
  })

  it('Shift-click selects a range; Gruppera som superset gives it the next free letter; Dela upp splits it', () => {
    render(<Harness rows={[row('r1', 'Knäböj', 'A'), row('r2', 'Rodd', 'A'), row('r3', 'Bänkpress'), row('r4', 'Chins')]} />)
    fireEvent.click(nameButton(2))
    fireEvent.click(nameButton(3), { shiftKey: true })
    expect(screen.getByTestId('selection-count').textContent).toBe('2 markerade')
    fireEvent.click(screen.getByRole('button', { name: 'Gruppera som superset' }))
    expect(latest().structural).toBe(true)
    expect(latest().drafts.map((d) => d.superset_group)).toEqual(['A', 'A', 'B', 'B'])
    expect(screen.getByTestId('superset-caption-2').textContent).toBe('Superset B · 2 varv')
    fireEvent.click(screen.getByRole('button', { name: 'Dela upp' }))
    expect(latest().drafts.map((d) => d.superset_group)).toEqual(['A', 'A', '', ''])
    // rows that are not next to each other cannot be grouped
    fireEvent.click(nameButton(0))
    fireEvent.click(nameButton(3), { metaKey: true })
    expect((screen.getByRole('button', { name: 'Gruppera som superset' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('✕ removes at once; Ångra puts the row back where it was', () => {
    render(<Harness rows={three()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ta bort · Rodd' }))
    expect(names()).toEqual(['Knäböj', 'Bänkpress'])
    expect(latest().structural).toBe(true)
    expect(screen.getByTestId('undo-status').textContent).toContain('Borttagen')
    fireEvent.click(screen.getByTestId('undo-remove'))
    expect(names()).toEqual(['Knäböj', 'Rodd', 'Bänkpress'])
    expect(latest().structural).toBe(true)
    expect(latest().drafts[1]!.id).toBeUndefined() // the save deleted it: it comes back as a new row
  })

  it('Esc closes Mer first, then clears the selection; Enter on a row opens Mer', () => {
    render(<Harness rows={three()} />)
    fireEvent.click(nameButton(1))
    fireEvent.keyDown(nameButton(1), { key: 'Enter' })
    expect(screen.getByTestId('row-expanded-1')).toBeTruthy()
    fireEvent.keyDown(nameButton(1), { key: 'Escape' })
    expect(screen.queryByTestId('row-expanded-1')).toBeNull()
    expect(screen.getByTestId('studio-row-1').dataset.selected).toBe('true')
    fireEvent.keyDown(nameButton(1), { key: 'Escape' })
    expect(screen.getByTestId('studio-row-1').dataset.selected).toBeUndefined()
  })

  it('Alt+↓ moves the selected row one step; ↓ moves the selection', () => {
    render(<Harness rows={three()} />)
    fireEvent.click(nameButton(0))
    fireEvent.keyDown(nameButton(0), { key: 'ArrowDown', altKey: true })
    expect(names()).toEqual(['Rodd', 'Knäböj', 'Bänkpress'])
    expect(latest().structural).toBe(true)
    fireEvent.keyDown(nameButton(1), { key: 'ArrowDown' })
    expect(screen.getByTestId('studio-row-2').dataset.selected).toBe('true')
    expect(screen.getByTestId('studio-row-1').dataset.selected).toBeUndefined()
  })

  it('a click on a row\'s body focuses the row, so its keys work next (Alt+↓, Delete); Shift-click selects no page text', () => {
    render(<Harness rows={three()} />)
    fireEvent.click(screen.getByTestId('compact-0'))
    expect(document.activeElement).toBe(nameButton(0))
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown', altKey: true })
    expect(names()).toEqual(['Rodd', 'Knäböj', 'Bänkpress'])
    const shiftDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true, shiftKey: true })
    screen.getByTestId('compact-2').dispatchEvent(shiftDown)
    expect(shiftDown.defaultPrevented).toBe(true)
    const plainDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    screen.getByTestId('compact-2').dispatchEvent(plainDown)
    expect(plainDown.defaultPrevented).toBe(false)
  })

  it('a varied row shows its summary; a row the API wrote in another shape says so', () => {
    const varied = row('r1', 'Knäböj', null, { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 3, load: { kind: 'kg', value: 90 } }], rest_s: 120 })
    const raw = row('r2', 'Rodd', null, { sets: [{ time_s: 600, load: { kind: 'zone', value: 2 } }, { distance_m: 400, load: { kind: 'zone', value: 4 } }] })
    render(<Harness rows={[varied, raw]} />)
    expect(within(screen.getByTestId('compact-0')).getByTestId('row-summary').textContent).toBe('5/3 @ 80/90 kg · vila 120 sVarierar per set')
    expect(within(screen.getByTestId('compact-1')).getByText('Skriven via API')).toBeTruthy()
    fireEvent.click(within(screen.getByTestId('compact-0')).getByTestId('row-summary'))
    expect(screen.getByTestId('row-expanded-0')).toBeTruthy()
  })

  it('a row whose sets carry their own rest (API-written) shows and edits that rest; differing rests show the row as varied', () => {
    const perSet = row('r1', 'Knäböj', null, { sets: [{ reps: 5, load: { kind: 'kg', value: 80 }, rest_s: 60 }, { reps: 5, load: { kind: 'kg', value: 80 }, rest_s: 60 }] })
    const mixed = row('r2', 'Rodd', null, { sets: [{ reps: 5, load: { kind: 'kg', value: 80 }, rest_s: 60 }, { reps: 5, load: { kind: 'kg', value: 80 }, rest_s: 90 }] })
    render(<Harness rows={[perSet, mixed]} />)
    const line = within(screen.getByTestId('compact-0'))
    expect((line.getByLabelText('Vila (s) · Knäböj') as HTMLInputElement).value).toBe('60')
    fireEvent.change(line.getByLabelText('Vila (s) · Knäböj'), { target: { value: '120' } })
    expect(rowFromDraft(latest().drafts[0]!).prescription.sets.map((x) => x.rest_s)).toEqual([120, 120])
    expect(within(screen.getByTestId('compact-1')).getByTestId('row-summary')).toBeTruthy()
    expect(within(screen.getByTestId('compact-1')).queryByLabelText('Vila (s) · Rodd')).toBeNull()
  })

  it('typing in a row keeps the active editor the same object (the library does not re-render per keystroke)', () => {
    render(<Harness rows={three()} />)
    const before = active
    expect(before).not.toBeNull()
    fireEvent.change(within(screen.getByTestId('compact-0')).getByLabelText('Vila (s) · Knäböj'), { target: { value: '120' } })
    fireEvent.change(within(screen.getByTestId('compact-0')).getByLabelText('Reps · Knäböj'), { target: { value: '8' } })
    expect(active).toBe(before)
    act(() => { active!.insert(exercise('x9', 'Utfall')) })
    expect(active).not.toBe(before)
    expect(active!.exerciseIds.has('x9')).toBe(true)
  })

  it('an empty workout shows the one calm sentence', () => {
    render(<Harness rows={[]} />)
    expect(screen.getByTestId('rows-empty').textContent).toContain('Passet är tomt')
  })
})
