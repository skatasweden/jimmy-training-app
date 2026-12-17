import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { ProgramSummary } from '@/hooks/usePrograms'

const items: ProgramSummary[] = []
const lastFilters: { value: unknown } = { value: null }
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'owner' }) }))
vi.mock('@/hooks/usePrograms', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/usePrograms')>()
  return {
    ...mod,
    usePrograms: (_orgId: string, filters: unknown) => {
      lastFilters.value = filters
      return { data: items, isLoading: false, isError: false }
    },
  }
})

import { ProgramsPage } from './ProgramsPage'

const pr = (over: Partial<ProgramSummary>): ProgramSummary => ({
  id: 'p1', org_id: 'o1', slug: 'grund', name: 'Grund', description: null, category: null, schedule_mode: 'sequence', length_weeks: null, is_template: false, day_count: 0,
  visibility: 'private', cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '', ...over,
})

function renderPage() {
  return render(<MemoryRouter initialEntries={['/o/o1/train/build/programs']}><ProgramsPage /></MemoryRouter>)
}
const rowNames = () => within(screen.getByTestId('program-list')).getAllByRole('link').map((l) => l.textContent ?? '')

describe('ProgramsPage', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); items.length = 0; lastFilters.value = null })

  it('empty list: one calm sentence + ONE primary "Nytt program"', () => {
    renderPage()
    expect(screen.getByText('Inga program ännu. Skapa det första och bygg det av passen.')).toBeTruthy()
    expect(screen.getAllByRole('link', { name: 'Nytt program' })).toHaveLength(1)
  })

  it('renders one card of row links with mode, weeks, day count and the Mall / Publikt badges', () => {
    items.push(
      pr({ id: 'p1', name: 'Grund', day_count: 3, visibility: 'public' }),
      pr({ id: 'p2', slug: 'vecka', name: 'Veckoprogram', schedule_mode: 'weekly', length_weeks: 6, day_count: 1, is_template: true }),
    )
    renderPage()
    const links = within(screen.getByTestId('program-list')).getAllByRole('link')
    expect(links).toHaveLength(2)
    expect(links[0].getAttribute('href')).toBe('/o/o1/train/build/programs/p1')
    expect(within(links[0]).getByText('Sekvens · 3 dagar')).toBeTruthy()
    expect(within(links[0]).getByText('Publikt')).toBeTruthy()
    expect(links[1].getAttribute('href')).toBe('/o/o1/train/build/programs/p2')
    expect(within(links[1]).getByText('Veckor · 6 veckor · 1 dag')).toBeTruthy()
    expect(within(links[1]).getByText('Mall')).toBeTruthy()
    expect(screen.queryByRole('group')).toBeNull() // no categories → no pills
  })

  it('category pills (with "Alla") are aria-pressed and filter the list; the meta line shows the category', () => {
    items.push(pr({ id: 'p1', name: 'Grund', category: 'Skidor', day_count: 3 }), pr({ id: 'p2', slug: 'sim', name: 'Simmaren', category: 'Simning', day_count: 2 }), pr({ id: 'p3', slug: 'bas', name: 'Bas', day_count: 1 }))
    renderPage()
    expect(screen.getByText('Skidor · Sekvens · 3 dagar')).toBeTruthy()
    const all = screen.getByRole('button', { name: 'Alla' })
    expect(all.getAttribute('aria-pressed')).toBe('true')
    const skidor = screen.getByRole('button', { name: 'Skidor' })
    fireEvent.click(skidor)
    expect(skidor.getAttribute('aria-pressed')).toBe('true')
    expect(all.getAttribute('aria-pressed')).toBe('false')
    expect(rowNames()).toHaveLength(1)
    expect(rowNames()[0]).toContain('Grund')
    fireEvent.click(all)
    expect(rowNames()).toHaveLength(3)
  })

  it('typing in the search passes q to the hook', () => {
    items.push(pr({}))
    renderPage()
    const search = screen.getByRole('searchbox')
    expect(search.getAttribute('type')).toBe('search')
    fireEvent.change(search, { target: { value: 'grund' } })
    expect(lastFilters.value).toEqual({ q: 'grund' })
    fireEvent.change(search, { target: { value: '' } })
    expect(lastFilters.value).toEqual({ q: '' })
  })
})
