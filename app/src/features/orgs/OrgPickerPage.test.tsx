import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import i18n from '../../locales'

const orgs: Array<{ id: string; name: string; slug: string; role: string; created_at: string }> = []
vi.mock('@/hooks/useOrganizations', () => ({
  useOrganizations: () => ({ data: orgs, isLoading: false, isError: false }),
  useCreateOrganization: () => ({ mutateAsync: vi.fn(), isPending: false, error: null }),
}))
vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'j@x.se' }, loading: false, signOut: vi.fn() }),
  roleLanding: (id: string, role: string) => (role === 'athlete' ? `/o/${id}/train` : `/o/${id}/coach`),
}))

import { OrgPickerPage } from './OrgPickerPage'

function Probe() { const l = useLocation(); return <div data-testid="loc">{l.pathname}</div> }

function renderPicker() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Probe />
      <Routes>
        <Route path="/" element={<OrgPickerPage />} />
        <Route path="/o/:orgId/*" element={<div>org page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('OrgPickerPage (D9: explicit choice, never auto-jump)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); orgs.length = 0 })

  it('with exactly one org it still shows the list and stays on / (no auto-navigate)', () => {
    // Not "Finsk Sisu" — the wordmark in the top bar carries that text too (getByText must be unique).
    orgs.push({ id: 'o1', name: 'Skidklubben', slug: 'skidklubben', role: 'owner', created_at: '2026-08-18' })
    renderPicker()
    expect(screen.getByText('Skidklubben')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Öppna' }).getAttribute('href')).toBe('/o/o1/coach')
    expect(screen.getByTestId('loc').textContent).toBe('/')
    expect(screen.queryByText('org page')).toBeNull()
  })
  it('an athlete membership links to /train', () => {
    orgs.push({ id: 'o2', name: 'Klubben', slug: 'klubben', role: 'athlete', created_at: '2026-08-18' })
    renderPicker()
    expect(screen.getByRole('link', { name: 'Öppna' }).getAttribute('href')).toBe('/o/o2/train')
  })
  it('with zero orgs it shows the inline create form', () => {
    renderPicker()
    expect(screen.getByRole('heading', { name: 'Skapa organisation' })).toBeTruthy()
    expect(screen.getByLabelText('Organisationens namn')).toBeTruthy()
  })
})
