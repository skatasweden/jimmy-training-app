import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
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
  return render(<MemoryRouter initialEntries={['/o/o1/coach/workouts']}><WorkoutsPage /></MemoryRouter>)
}

describe('WorkoutsPage (slice 4)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); items.length = 0; lastFilters.value = null })

  it('empty list: one calm sentence + ONE primary "Nytt pass"', () => {
    renderPage()
    expect(screen.getByText('Inga pass ännu. Skapa det första och bygg det av övningar ur biblioteket.')).toBeTruthy()
    expect(screen.getAllByRole('link', { name: 'Nytt pass' })).toHaveLength(1)
  })

  it('renders rows with exercise count, duration and tags, linking to the editor', () => {
    items.push(wo({ id: 'w1', name: 'Pass A', exercise_count: 3, est_duration_min: 45, tags: ['styrka'] }), wo({ id: 'w2', slug: 'pass-b', name: 'Pass B', exercise_count: 1 }))
    renderPage()
    expect(screen.getByText('2 pass')).toBeTruthy()
    expect(screen.getByText('3 övningar · 45 min')).toBeTruthy()
    expect(screen.getByText('1 övning')).toBeTruthy()
    expect(screen.getByText('Styrka')).toBeTruthy() // a common tag is shown in the reader's language
    expect(screen.getByRole('link', { name: 'Pass A' }).getAttribute('href')).toBe('/o/o1/coach/workouts/w1')
    expect(screen.getAllByRole('link', { name: 'Nytt pass' })).toHaveLength(1)
  })

  it('typing in the search passes q to the hook; clear resets', () => {
    items.push(wo({}))
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('Sök på namn …'), { target: { value: 'ben' } })
    expect(lastFilters.value).toEqual({ q: 'ben' })
    fireEvent.click(screen.getByRole('button', { name: 'Rensa sökning' }))
    expect(lastFilters.value).toEqual({ q: '' })
  })
})
