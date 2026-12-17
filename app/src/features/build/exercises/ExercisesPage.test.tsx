import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { Exercise } from '@/hooks/useExercises'

const items: Exercise[] = []
const images: { value: Record<string, string> } = { value: {} }
const calls: { filters: unknown[] } = { filters: [] }
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'owner' }) }))
vi.mock('@/hooks/useExercises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExercises')>()
  return {
    ...mod,
    useExercises: (_orgId: string, filters?: unknown) => {
      calls.filters.push(filters)
      return { data: items, isLoading: false, isError: false }
    },
    useExerciseImages: () => ({ data: images.value }),
    useExerciseMediaUrls: () => ({ data: undefined }),
    useCreateExercise: () => ({ mutateAsync: vi.fn(), isPending: false }),
  }
})

import { ExercisesPage } from './ExercisesPage'

const ex = (over: Partial<Exercise>): Exercise => ({
  id: 'e1', org_id: null, slug: 'knaboj', name: 'Knäböj', name_en: null, translations: {}, description: null, movement_pattern: 'squat',
  primary_muscles: [], secondary_muscles: [], equipment: ['barbell'], load_type: 'weight', video_url: null,
  media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '', ...over,
} as Exercise)

function renderPage() {
  return render(<MemoryRouter initialEntries={['/o/o1/train/build/exercises']}><ExercisesPage /></MemoryRouter>)
}
const tiles = () => screen.queryAllByTestId('gallery-tile')
const tileNames = () => tiles().map((t) => t.textContent)

describe('ExercisesPage — the exercise gallery', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); items.length = 0; images.value = {}; calls.filters = [] })

  it('fetches the whole list once with no filters; an empty list still offers the create tile', () => {
    renderPage()
    expect(calls.filters.every((f) => f === undefined)).toBe(true)
    expect(screen.getByTestId('gallery-count').textContent).toBe('0 övningar')
    expect(tiles()).toHaveLength(0)
    expect(screen.getByTestId('gallery-create').getAttribute('href')).toBe('/o/o1/train/build/exercises/new')
  })

  it('renders tiles (name, movement · equipment, picture) that link to the exercise', () => {
    items.push(ex({}), ex({ id: 'e2', slug: 'lopning', name: 'Löpning', movement_pattern: 'locomotion', load_type: 'time', equipment: ['bodyweight'] }))
    images.value = { e1: 'https://img/e1.jpg' }
    renderPage()
    expect(screen.getByTestId('gallery-count').textContent).toBe('2 övningar')
    expect(tiles()).toHaveLength(2)
    const [first, second] = tiles()
    expect(first.getAttribute('href')).toBe('/o/o1/train/build/exercises/e1')
    expect(within(first).getByText('Knäböj · Skivstång')).toBeTruthy()
    expect(first.querySelector('img')?.getAttribute('src')).toBe('https://img/e1.jpg')
    expect(second.getAttribute('href')).toBe('/o/o1/train/build/exercises/e2')
    expect(within(second).getByText('Förflyttning · Kroppsvikt')).toBeTruthy()
    expect(second.querySelector('img')).toBeNull()
  })

  it('search filters in the browser (accent-insensitive) and the create tile carries the name until it exists exactly', () => {
    items.push(ex({}), ex({ id: 'e2', slug: 'lopning', name: 'Löpning', movement_pattern: 'locomotion' }))
    renderPage()
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: 'lop' } })
    expect(tileNames()).toEqual([expect.stringContaining('Löpning')])
    expect(screen.getByTestId('gallery-create').getAttribute('href')).toBe('/o/o1/train/build/exercises/new?name=lop')
    fireEvent.change(search, { target: { value: 'Knäböj' } })
    expect(tileNames()).toEqual([expect.stringContaining('Knäböj')])
    expect(screen.queryByTestId('gallery-create')).toBeNull()
    fireEvent.change(search, { target: { value: 'Marklyft' } })
    expect(tiles()).toHaveLength(0)
    expect(screen.getByTestId('gallery-create').getAttribute('href')).toBe('/o/o1/train/build/exercises/new?name=Marklyft')
    // the hook is never asked to filter
    expect(calls.filters.every((f) => f === undefined)).toBe(true)
  })

  it('movement pills are aria-pressed toggles; "Rensa filter" clears everything', () => {
    items.push(ex({}), ex({ id: 'e2', slug: 'mark', name: 'Marklyft', movement_pattern: 'hinge' }))
    renderPage()
    expect(screen.getByRole('button', { name: 'Alla' }).getAttribute('aria-pressed')).toBe('true')
    const hinge = screen.getByRole('button', { name: 'Höftfällning' })
    fireEvent.click(hinge)
    expect(hinge.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Alla' }).getAttribute('aria-pressed')).toBe('false')
    expect(tileNames()).toEqual([expect.stringContaining('Marklyft')])
    fireEvent.click(hinge)
    expect(hinge.getAttribute('aria-pressed')).toBe('false')
    expect(tiles()).toHaveLength(2)
    fireEvent.click(hinge)
    fireEvent.click(screen.getByRole('button', { name: 'Rensa filter' }))
    expect(tiles()).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Rensa filter' })).toBeNull()
  })

  it('the Filter sheet narrows by load, equipment and video; the button counts the active filters', () => {
    items.push(
      ex({}),
      ex({ id: 'e2', slug: 'plank', name: 'Planka', movement_pattern: 'core', load_type: 'time', equipment: ['bodyweight'], video_url: 'https://v' }),
    )
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
    const sheet = screen.getByRole('dialog')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Har video' }))
    expect(within(sheet).getByRole('button', { name: 'Har video' }).getAttribute('aria-pressed')).toBe('true')
    expect(tileNames()).toEqual([expect.stringContaining('Planka')])
    fireEvent.click(within(sheet).getByRole('button', { name: 'Saknar video' }))
    expect(tileNames()).toEqual([expect.stringContaining('Knäböj')])
    fireEvent.click(within(sheet).getByRole('button', { name: 'Saknar video' })) // toggles off
    fireEvent.click(within(within(sheet).getByRole('group', { name: 'Belastning' })).getByRole('button', { name: 'Tid' }))
    expect(tileNames()).toEqual([expect.stringContaining('Planka')])
    fireEvent.click(within(sheet).getByRole('button', { name: 'Visa 1 övning' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Filter · 1' })).toBeTruthy()
  })
})
