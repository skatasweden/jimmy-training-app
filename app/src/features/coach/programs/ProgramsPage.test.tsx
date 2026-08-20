import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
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
  id: 'p1', org_id: 'o1', slug: 'grund', name: 'Grund', description: null, schedule_mode: 'sequence', length_weeks: null, is_template: false, day_count: 0,
  cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '', ...over,
})

function renderPage() {
  return render(<MemoryRouter initialEntries={['/o/o1/coach/programs']}><ProgramsPage /></MemoryRouter>)
}

describe('ProgramsPage (slice 5)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); items.length = 0; lastFilters.value = null })

  it('empty list: one calm sentence + ONE primary "Nytt program"', () => {
    renderPage()
    expect(screen.getByText('Inga program ännu. Skapa det första och bygg det av passen.')).toBeTruthy()
    expect(screen.getAllByRole('link', { name: 'Nytt program' })).toHaveLength(1)
  })

  it('renders rows with mode, weeks, day count and the template badge, linking to the editor', () => {
    items.push(pr({ id: 'p1', name: 'Grund', day_count: 3 }), pr({ id: 'p2', slug: 'vecka', name: 'Veckoprogram', schedule_mode: 'weekly', length_weeks: 6, day_count: 1, is_template: true }))
    renderPage()
    expect(screen.getByText('2 program')).toBeTruthy()
    expect(screen.getByText('Sekvens · 3 dagar')).toBeTruthy()
    expect(screen.getByText('Veckor · 6 veckor · 1 dag')).toBeTruthy()
    expect(screen.getByText('Mall')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Grund' }).getAttribute('href')).toBe('/o/o1/coach/programs/p1')
    expect(screen.getAllByRole('link', { name: 'Nytt program' })).toHaveLength(1)
  })

  it('typing in the search passes q to the hook; clear resets', () => {
    items.push(pr({}))
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('Sök på namn …'), { target: { value: 'grund' } })
    expect(lastFilters.value).toEqual({ q: 'grund' })
    fireEvent.click(screen.getByRole('button', { name: 'Rensa sökning' }))
    expect(lastFilters.value).toEqual({ q: '' })
  })
})
