import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'

const org = { id: 'o1', name: 'Pia', slug: 'u-abc', join_mode: 'invite', is_personal: true, created_by: 'u1', created_at: '', updated_at: '' }
let programs: unknown[] = []
let assignments: unknown[] = []
const openOrgs: Array<{ id: string; name: string; slug: string }> = []
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org, role: 'owner' }) }))
vi.mock('@/hooks/useProfile', () => ({ useProfile: () => ({ data: { display_name: 'Pia' } }) }))
vi.mock('@/hooks/usePrograms', () => ({ usePrograms: () => ({ data: programs, isLoading: false }) }))
vi.mock('@/hooks/useAssignments', () => ({ useAssignments: () => ({ data: assignments, isLoading: false }) }))
vi.mock('@/hooks/useOrganizations', () => ({
  useOpenOrganizations: () => ({ data: openOrgs, isLoading: false }),
  useJoinOrganization: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

import { CoachHomePage } from './CoachHomePage'

describe('CoachHomePage welcome card (personal space)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    programs = []
    assignments = []
    openOrgs.length = 0
    org.is_personal = true
  })

  function renderPage() {
    return render(<MemoryRouter><CoachHomePage /></MemoryRouter>)
  }

  it('renders the welcome card with the paths while the space is empty', () => {
    openOrgs.push({ id: 'fs', name: 'Finsk Sisu', slug: 'finsk-sisu' })
    renderPage()
    expect(screen.getByText('Kom igång')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Skapa ditt första program' }).getAttribute('href')).toBe('/o/o1/coach/programs/new')
    expect(screen.getByRole('link', { name: 'Utforska program' }).getAttribute('href')).toBe('/utforska')
    expect(screen.getByText('Finsk Sisu')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Följ' })).toBeTruthy()
  })

  it('is dismissible and stays dismissed (localStorage)', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Dölj' }))
    expect(screen.queryByText('Kom igång')).toBeNull()
    expect(localStorage.getItem('welcome:o1')).toBe('1')
  })

  it('does not render once the space has a program, or in a non-personal org', () => {
    programs = [{ id: 'p1' }]
    renderPage()
    expect(screen.queryByText('Kom igång')).toBeNull()
    programs = []
    org.is_personal = false
    renderPage()
    expect(screen.queryByText('Kom igång')).toBeNull()
  })
})
