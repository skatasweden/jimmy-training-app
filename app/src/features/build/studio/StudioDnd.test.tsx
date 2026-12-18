import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import i18n from '../../../locales'
import { draftFromRow, type RowDraft } from '@/lib/prescription'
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
import { StudioScope } from './StudioContext'
import { StudioDnd } from './StudioDnd'
import { libraryDragId, type LibraryDragData } from './studio-drop'

const row = (id: string, name: string): WorkoutRow => ({
  id, position: 0, exercise_id: `e-${id}`, superset_group: null,
  prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }], rest_s: 90 },
  exercise: { id: `e-${id}`, name, load_type: 'weight', movement_pattern: 'squat', deleted: false },
})
const workout = (rows: WorkoutRow[]): Workout => ({
  id: 'w1', org_id: 'o1', slug: 'w', name: 'Benpass', description: null, est_duration_min: null, tags: [], cover: null, cover_url: null,
  rows: rows.map((r, position) => ({ ...r, position })),
  coach: { steps: [], totals: { steps: 0, timed_steps: 0, work_s: 0, rest_s: 0, estimated_s: 0 }, warnings: [] },
  created_by: null, created_at: '', updated_at: '',
})
const deadlift: Exercise = { id: 'x9', org_id: null, slug: 'x9', name: 'Marklyft', name_en: null, translations: {}, description: null, movement_pattern: 'hinge', primary_muscles: [], secondary_muscles: [], equipment: [], load_type: 'weight', video_url: null, media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '' }

const calls: Array<{ drafts: RowDraft[]; structural: boolean }> = []

/** A library item as LibraryPane makes it (the same id and payload), without the list around it. */
function FakeLibraryItem() {
  const data: LibraryDragData = { kind: 'library', exercise: deadlift, name: 'Marklyft', image: null }
  const { setNodeRef, listeners } = useDraggable({ id: libraryDragId(deadlift.id), data })
  return <div ref={setNodeRef} {...listeners} data-testid="fake-library-item">Marklyft</div>
}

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
        <StudioDnd>
          <RowsPane editor={editor} workout={w} exerciseHref={(id) => `/x/${id}`} linkState={{ from: { label: 'Benpass', to: '/w1' } }} />
          <FakeLibraryItem />
        </StudioDnd>
      </StudioScope>
    </MemoryRouter>
  )
}

const names = () => screen.getAllByTestId(/^row-name-\d+$/).map((b) => b.textContent)

/**
 * jsdom lays nothing out: give the rows 72px each from y = 100 (x 100–700), the end zone under
 * them, and the library item far to the right (x 900, y 500), so dnd-kit's own measuring and
 * collision run as in a browser.
 */
function layOut() {
  const rect = (top: number, left: number, width: number, height: number) => ({ top, left, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect
  return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const id = (this as HTMLElement).dataset?.testid ?? ''
    const li = /^studio-li-(\d+)$/.exec(id)
    if (li) return rect(100 + Number(li[1]) * 72, 100, 600, 72)
    if (id === 'rows-end-zone') return rect(100 + document.querySelectorAll('[data-testid^="studio-li-"]').length * 72 + 12, 100, 600, 64)
    if (id === 'fake-library-item') return rect(480, 900, 300, 60)
    return rect(0, 0, 0, 0)
  })
}

/** jsdom has no PointerEvent: a MouseEvent with the two fields dnd-kit's PointerSensor reads. */
class FakePointerEvent extends MouseEvent {
  isPrimary: boolean
  pointerId: number
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init)
    this.isPrimary = init.isPrimary ?? true
    this.pointerId = init.pointerId ?? 1
  }
}
const realPointerEvent = (window as { PointerEvent?: unknown }).PointerEvent

function pointer(type: 'pointerDown' | 'pointerMove' | 'pointerUp', target: Document | Element, x: number, y: number) {
  fireEvent[type](target, { clientX: x, clientY: y, isPrimary: true, button: 0, pointerId: 1 })
}

/** Press on the library item, move in steps to (x, y), let go. */
function dragTo(x: number, y: number) {
  const item = screen.getByTestId('fake-library-item')
  act(() => pointer('pointerDown', item, 910, 500))
  act(() => pointer('pointerMove', document, 900, 490)) // past the 4px activation distance
  act(() => pointer('pointerMove', document, (900 + x) / 2, (490 + y) / 2))
  act(() => pointer('pointerMove', document, x, y))
  return () => act(() => pointer('pointerUp', document, x, y))
}

describe('the studio DndContext: a library item dragged into the rows', () => {
  let spy: ReturnType<typeof layOut>
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    calls.length = 0
    mockViewport(1300)
    spy = layOut()
    ;(window as { PointerEvent?: unknown }).PointerEvent = FakePointerEvent
  })
  afterEach(() => {
    spy.mockRestore()
    unmockViewport()
    ;(window as { PointerEvent?: unknown }).PointerEvent = realPointerEvent
  })

  it('dropped between rows 2 and 3 it lands there, is saved once (structural) and becomes the selected row', () => {
    render(<Harness rows={[row('r1', 'Knäböj'), row('r2', 'Rodd'), row('r3', 'Bänkpress')]} />)
    const drop = dragTo(400, 240) // row 2 is 172–244: its lower half
    expect(screen.getAllByTestId('drop-line')).toHaveLength(1)
    expect(screen.getByTestId('rows-end-zone').textContent).toBe('Släpp här')
    drop()
    expect(names()).toEqual(['Knäböj', 'Rodd', 'Marklyft', 'Bänkpress'])
    expect(calls).toHaveLength(1)
    expect(calls[0]!.structural).toBe(true)
    expect(screen.getByTestId('studio-row-2').dataset.selected).toBe('true')
    expect(screen.queryByTestId('drop-line')).toBeNull()
    expect(screen.getByTestId('rows-end-zone').textContent).toBe('')
  })

  it('the upper half of the first row → first; the end zone → last', () => {
    render(<Harness rows={[row('r1', 'Knäböj'), row('r2', 'Rodd')]} />)
    dragTo(400, 110)()
    expect(names()).toEqual(['Marklyft', 'Knäböj', 'Rodd'])
    dragTo(400, 100 + 3 * 72 + 30)() // three rows now; the end zone starts 12px under them
    expect(names()).toEqual(['Marklyft', 'Knäböj', 'Rodd', 'Marklyft'])
    expect(calls).toHaveLength(2)
  })

  it('let go outside the rows (back over the library): nothing changes, nothing is saved', () => {
    render(<Harness rows={[row('r1', 'Knäböj'), row('r2', 'Rodd')]} />)
    dragTo(950, 300)()
    expect(names()).toEqual(['Knäböj', 'Rodd'])
    expect(calls).toHaveLength(0)
  })

  it('the rows still reorder inside the shared context (↑/↓ path unchanged: Alt+↓)', () => {
    render(<Harness rows={[row('r1', 'Knäböj'), row('r2', 'Rodd')]} />)
    fireEvent.click(screen.getByTestId('row-name-0'))
    fireEvent.keyDown(screen.getByTestId('row-name-0'), { key: 'ArrowDown', altKey: true })
    expect(names()).toEqual(['Rodd', 'Knäböj'])
  })
})
