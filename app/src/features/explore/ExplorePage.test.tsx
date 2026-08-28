import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../locales'

let items: unknown[] = []
vi.mock('@/hooks/useExplore', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useExplorePrograms: () => ({ data: items, isLoading: false, isError: false }),
}))
vi.mock('@/hooks/useOrganizations', () => ({ useOrganizations: () => ({ data: [], isLoading: false }) }))
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1', email: 'j@x.se' }, loading: false, signOut: vi.fn() }), roleLanding: () => '/' }))
vi.mock('@/lib/org-context', () => ({ useOptionalActiveOrg: () => null }))

import { ExplorePage } from './ExplorePage'

describe('ExplorePage', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); items = []; localStorage.clear() })

  it('renders rows with creator + meta and filters by category chip', () => {
    items = [
      { id: 'p1', name: 'Basblock', description: null, category: 'Skidor', schedule_mode: 'sequence', length_weeks: null, day_count: 4, cover_url: null, creator: { org_id: 'o1', name: 'Finsk Sisu' } },
      { id: 'p2', name: 'Styrka', description: null, category: 'Gym', schedule_mode: 'weekly', length_weeks: 6, day_count: 12, cover_url: null, creator: { org_id: 'o2', name: 'Pia' } },
    ]
    render(<MemoryRouter><ExplorePage /></MemoryRouter>)
    const main = within(screen.getByRole('main'))
    expect(main.getByText('Basblock')).toBeTruthy()
    // The creator appears on the row AND as a filter chip (two creators → chips render).
    expect(main.getAllByText('Finsk Sisu').length).toBeGreaterThan(0)
    expect(main.getByRole('link', { name: /Basblock/ }).getAttribute('href')).toBe('/utforska/p1')
    fireEvent.click(main.getByRole('button', { name: 'Skidor' }))
    expect(main.queryByText('Styrka')).toBeNull()
    expect(main.getByText('Basblock')).toBeTruthy()
  })

  it('empty state without programs', () => {
    render(<MemoryRouter><ExplorePage /></MemoryRouter>)
    expect(screen.getByText('Inga publika program ännu.')).toBeTruthy()
  })
})
