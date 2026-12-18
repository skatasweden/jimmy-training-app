import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useMemo, useEffect } from 'react'
import i18n from '../../../locales'
import type { Exercise } from '@/hooks/useExercises'
import { mockViewport, unmockViewport } from '@/test/viewport'

const ex = (over: Partial<Exercise> & { id: string; name: string }): Exercise => ({
  org_id: null, slug: over.id, name_en: null, translations: {}, description: null, movement_pattern: 'squat', primary_muscles: [], secondary_muscles: [],
  equipment: [], load_type: 'weight', video_url: null, media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '', ...over,
})
const library: Exercise[] = [
  ex({ id: 'e1', name: 'Knäböj', primary_muscles: ['quads', 'glutes'], equipment: ['barbell'] }),
  ex({ id: 'e2', name: 'Bänkpress', movement_pattern: 'push_h', equipment: ['barbell'] }),
  ex({ id: 'e3', name: 'Utfall', primary_muscles: ['glutes'], equipment: ['dumbbell'], load_type: 'bodyweight' }),
  ex({ id: 'e4', name: 'Frontböj', primary_muscles: ['quads', 'glutes'], equipment: ['barbell'] }),
]

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Mitt' }, role: 'owner' }) }))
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

import { LibraryPane } from './LibraryPane'
import { StudioScope, useRegisterEditor, useStudio, type LibraryMode } from './StudioContext'
import { StudioDnd } from './StudioDnd'

const editor = { insert: vi.fn(), insertAfter: vi.fn(), swap: vi.fn() }
let setMode: (m: LibraryMode) => void = () => {}
let currentMode: LibraryMode = { kind: 'browse' }
function FakeEditor({ anchor }: { anchor: string | null }) {
  const active = useMemo(() => ({ ...editor, anchorName: anchor, exerciseIds: new Set(['e2']), full: null, rowName: () => 'Knäböj' }), [anchor])
  useRegisterEditor(active)
  const s = useStudio()
  useEffect(() => { setMode = s.setLibraryMode; currentMode = s.libraryMode })
  return null
}
function renderPane(anchor: string | null = 'Knäböj', opts: { dnd?: boolean } = {}) {
  const pane = <LibraryPane />
  return render(<StudioScope><FakeEditor anchor={anchor} />{opts.dnd ? <StudioDnd>{pane}</StudioDnd> : pane}</StudioScope>)
}
const items = () => screen.getAllByTestId('library-item').map((li) => li.querySelector('[data-testid="library-name"]')?.textContent)
const search = () => screen.getByPlaceholderText('Sök övning — Enter lägger till')

describe('LibraryPane', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    for (const f of Object.values(editor)) f.mockReset()
    mockViewport(1300)
  })
  afterEach(() => unmockViewport())

  it('lists every exercise; + adds through the active editor; the hint says where it lands; "I passet" marks what is there', () => {
    renderPane()
    expect(items()).toEqual(['Knäböj', 'Bänkpress', 'Utfall', 'Frontböj'])
    expect(screen.getByTestId('library-hint').textContent).toBe('Läggs in efter Knäböj')
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till Utfall' }))
    expect(editor.insert).toHaveBeenCalledWith(library[2])
    expect(within(screen.getAllByTestId('library-item')[1]!).getByText('I passet')).toBeTruthy()
  })

  it('nothing selected: "Läggs in sist"', () => {
    renderPane(null)
    expect(screen.getByTestId('library-hint').textContent).toBe('Läggs in sist')
  })

  it('Enter in the search adds the first hit and keeps the search; no hit opens Skapa with the name', () => {
    renderPane()
    fireEvent.change(search(), { target: { value: 'böj' } })
    expect(items()).toEqual(['Knäböj', 'Frontböj'])
    fireEvent.keyDown(search(), { key: 'Enter' })
    expect(editor.insert).toHaveBeenCalledWith(library[0])
    expect((search() as HTMLInputElement).value).toBe('böj')
    fireEvent.change(search(), { target: { value: 'Pistolböj' } })
    fireEvent.keyDown(search(), { key: 'Enter' })
    expect(screen.getByTestId('library-create')).toBeTruthy()
    expect((screen.getByLabelText('Namn') as HTMLInputElement).value).toBe('Pistolböj')
    expect(screen.getByRole('button', { name: 'Skapa och lägg till' })).toBeTruthy()
  })

  it('Enter adds the exact name, not the first in the list order ("Knäböj" never adds "Gobletknäböj")', () => {
    library.unshift(ex({ id: 'e0', name: 'Gobletknäböj', primary_muscles: ['quads'] }))
    try {
      renderPane()
      fireEvent.change(search(), { target: { value: 'Knäböj' } })
      expect(items()).toEqual(['Knäböj', 'Gobletknäböj'])
      fireEvent.keyDown(search(), { key: 'Enter' })
      expect(editor.insert).toHaveBeenCalledWith(expect.objectContaining({ id: 'e1' }))
    } finally {
      library.shift()
    }
  })

  it('the Skapa row appears only when no exercise has that exact name', () => {
    renderPane()
    fireEvent.change(search(), { target: { value: 'knäböj' } })
    expect(screen.queryByTestId('library-create-row')).toBeNull()
    fireEvent.change(search(), { target: { value: 'knä' } })
    expect(screen.getByTestId('library-create-row').textContent).toContain('Skapa ”knä”')
  })

  it('similar mode: the same movement only, ranked by shared muscles; + adds after that row', () => {
    renderPane()
    act(() => setMode({ kind: 'similar', rowKey: 'k1', exerciseId: 'e1' }))
    expect(screen.getByTestId('library-mode').textContent).toContain('Liknar Knäböj')
    expect(items()).toEqual(['Frontböj', 'Utfall'])
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till Frontböj' }))
    expect(editor.insertAfter).toHaveBeenCalledWith('k1', library[3])
    fireEvent.click(screen.getByRole('button', { name: 'Visa alla' }))
    expect(items()).toHaveLength(4)
  })

  it('swap mode: Byt swaps the row\'s exercise, then the library is back to browsing', () => {
    renderPane()
    act(() => setMode({ kind: 'swap', rowKey: 'k1', exerciseId: 'e1' }))
    expect(screen.getByTestId('library-mode').textContent).toContain('Byt Knäböj mot …')
    expect(screen.queryByTestId('library-add')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Byt · Frontböj' }))
    expect(editor.swap).toHaveBeenCalledWith('k1', library[3])
    expect(currentMode).toEqual({ kind: 'browse' })
    expect(screen.queryByTestId('library-mode')).toBeNull()
  })

  it('the filter block narrows the list in place (no sheet)', () => {
    renderPane()
    fireEvent.click(screen.getByTestId('library-filter'))
    const block = within(screen.getByTestId('library-filters'))
    fireEvent.click(block.getByRole('button', { name: 'Hantel' }))
    expect(items()).toEqual(['Utfall'])
    expect(screen.getByTestId('library-filter').textContent).toBe('Filter (1)')
    fireEvent.click(block.getByRole('button', { name: 'Hantel' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Rörelsemönster' })).getByRole('button', { name: 'Press horisontellt' }))
    expect(items()).toEqual(['Bänkpress'])
  })

  it('outside the studio frame nothing drags; inside it the picture + name drag (mouse/thumb) while click, + and Enter work as before', () => {
    const { unmount } = renderPane()
    expect(screen.getAllByTestId('library-drag')[0]!.getAttribute('title')).toBeNull()
    unmount()
    renderPane('Knäböj', { dnd: true })
    const body = screen.getAllByTestId('library-drag')[2]!
    expect(body.getAttribute('title')).toBe('Dra in i passet')
    expect(body.className).toContain('cursor-grab')
    expect(body.getAttribute('aria-roledescription')).toBeNull() // no keyboard drag: Enter/Space stay the preview's
    fireEvent.keyDown(body, { key: 'Enter' })
    fireEvent.click(body)
    expect(body.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till Utfall' }))
    expect(editor.insert).toHaveBeenCalledWith(library[2])
    // swap mode: Byt is the only action, nothing to drag
    act(() => setMode({ kind: 'swap', rowKey: 'k1', exerciseId: 'e1' }))
    expect(screen.getAllByTestId('library-drag').every((b) => b.getAttribute('title') === null)).toBe(true)
  })
})
