import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { WorkoutSummary } from '@/hooks/useWorkouts'

const items: WorkoutSummary[] = []
const lastFilters: { value: unknown } = { value: null }
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'owner' }) }))
vi.mock('@/hooks/useWorkouts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useWorkouts')>()
  return {
    ...mod,
    useWorkouts: (_orgId: string, filters: unknown) => {
      lastFilters.value = filters
      return { data: items, isLoading: false, isError: false }
    },
  }
})

import { WorkoutsPage } from './WorkoutsPage'

const wo = (over: Partial<WorkoutSummary>): WorkoutSummary => ({
  id: 'w1', org_id: 'o1', slug: 'pass-a', name: 'Pass A', description: null, est_duration_min: null, tags: [], exercise_count: 0,
  cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '', ...over,
})

function renderPage() {
  return render(<MemoryRouter initialEntries={['/o/o1/train/build/workouts']}><WorkoutsPage /></MemoryRouter>)
}

describe('WorkoutsPage', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); items.length = 0; lastFilters.value = null })

  it('empty list: one calm sentence + ONE primary "Nytt pass" (the header action steps aside)', () => {
    renderPage()
    expect(screen.getByText('Inga pass ännu. Skapa det första och bygg det av övningar ur biblioteket.')).toBeTruthy()
    expect(screen.getAllByRole('link', { name: 'Nytt pass' })).toHaveLength(1)
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('renders one card of row links with exercise count and duration', () => {
    items.push(wo({ id: 'w1', name: 'Pass A', exercise_count: 3, est_duration_min: 45 }), wo({ id: 'w2', slug: 'pass-b', name: 'Pass B', exercise_count: 1 }))
    renderPage()
    const list = screen.getByTestId('workout-list')
    const links = within(list).getAllByRole('link')
    expect(links).toHaveLength(2)
    expect(links[0].getAttribute('href')).toBe('/o/o1/train/build/workouts/w1')
    expect(within(links[0]).getByText('Pass A')).toBeTruthy()
    expect(within(links[0]).getByText('3 övningar · 45 min')).toBeTruthy()
    expect(links[1].getAttribute('href')).toBe('/o/o1/train/build/workouts/w2')
    expect(within(links[1]).getByText('1 övning')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Ny' }).getAttribute('href')).toBe('/o/o1/train/build/workouts/new')
  })

  it('typing in the search passes q to the hook; no match shows the filtered-empty text', () => {
    items.push(wo({}))
    renderPage()
    const search = screen.getByRole('searchbox')
    expect(search.getAttribute('type')).toBe('search')
    fireEvent.change(search, { target: { value: 'ben' } })
    expect(lastFilters.value).toEqual({ q: 'ben' })
    items.length = 0
    fireEvent.change(search, { target: { value: 'benx' } })
    expect(lastFilters.value).toEqual({ q: 'benx' })
    expect(screen.queryByTestId('workout-list')).toBeNull()
    expect(screen.getByRole('searchbox')).toBeTruthy() // a search with no hits is not the empty library
  })
})
