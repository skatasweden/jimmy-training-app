import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import i18n from '../../locales'

const orgs: Array<{ id: string; name: string; slug: string; role: string; created_at: string }> = []
const openOrgs: Array<{ id: string; name: string; slug: string }> = []
const joinMutate = vi.fn()
vi.mock('@/hooks/useOrganizations', () => ({
  useOrganizations: () => ({ data: orgs, isLoading: false, isError: false }),
  useCreateOrganization: () => ({ mutateAsync: vi.fn(), isPending: false, error: null }),
  useOpenOrganizations: () => ({ data: openOrgs, isLoading: false, isError: false }),
  useJoinOrganization: () => ({ mutateAsync: joinMutate, isPending: false, variables: undefined }),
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
  beforeEach(async () => { await i18n.changeLanguage('sv'); orgs.length = 0; openOrgs.length = 0; joinMutate.mockReset() })

  it('with exactly one org it still shows the list and stays on / (no auto-navigate)', () => {
    // Scoped to <main>: the AppShell sidebar lists the same org name in its "Organisationer" group.
    orgs.push({ id: 'o1', name: 'Skidklubben', slug: 'skidklubben', role: 'owner', created_at: '2026-08-18' })
    renderPicker()
    expect(within(screen.getByRole('main')).getByText('Skidklubben')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Öppna' }).getAttribute('href')).toBe('/o/o1/coach')
    expect(screen.getByTestId('loc').textContent).toBe('/')
    expect(screen.queryByText('org page')).toBeNull()
  })
  it('an athlete membership links to /train', () => {
    orgs.push({ id: 'o2', name: 'Klubben', slug: 'klubben', role: 'athlete', created_at: '2026-08-18' })
    renderPicker()
    expect(screen.getByRole('link', { name: 'Öppna' }).getAttribute('href')).toBe('/o/o2/train')
  })
  it('with zero orgs and no open orgs: welcome view, create form only behind the coach-track button', () => {
    renderPicker()
    expect(screen.getByRole('heading', { name: 'Kom igång' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Är du coach?' })).toBeTruthy()
    expect(screen.getByText(/ingen öppen organisation att följa/)).toBeTruthy()
    expect(screen.queryByLabelText('Organisationens namn')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Skapa organisation' }))
    expect(screen.getByLabelText('Organisationens namn')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    expect(screen.queryByLabelText('Organisationens namn')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Är du coach?' })).toBeTruthy()
  })

  it('with zero orgs and no open orgs there is no "Öppna organisationer" section', () => {
    renderPicker()
    expect(screen.queryByRole('heading', { name: 'Öppna organisationer' })).toBeNull()
  })
  it('open orgs I am not in are listed with a "Följ" button; joining navigates to /train', async () => {
    orgs.push({ id: 'o1', name: 'Skidklubben', slug: 'skidklubben', role: 'owner', created_at: '2026-08-18' })
    openOrgs.push({ id: 'fs', name: 'Sisu Ski', slug: 'sisu-ski' })
    joinMutate.mockResolvedValue({ org_id: 'fs', role: 'athlete', created: true })
    renderPicker()
    expect(screen.getByRole('heading', { name: 'Öppna organisationer' })).toBeTruthy()
    expect(screen.getByText('Sisu Ski')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Följ' }))
    expect(joinMutate).toHaveBeenCalledWith('fs')
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/o/fs/train'))
  })
  it('with zero orgs but an open org, "Följ" comes first and the create form is behind a button', () => {
    openOrgs.push({ id: 'fs', name: 'Sisu Ski', slug: 'sisu-ski' })
    renderPicker()
    expect(screen.getByRole('button', { name: 'Följ' })).toBeTruthy()
    expect(screen.queryByLabelText('Organisationens namn')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Skapa organisation' }))
    expect(screen.getByLabelText('Organisationens namn')).toBeTruthy()
  })

  it('a member (has orgs) keeps the "Ny organisation" header action, no welcome copy', () => {
    orgs.push({ id: 'o1', name: 'Skidklubben', slug: 'skidklubben', role: 'owner', created_at: '2026-08-18' })
    renderPicker()
    expect(screen.queryByRole('heading', { name: 'Kom igång' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Är du coach?' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ny organisation' }))
    expect(screen.getByLabelText('Organisationens namn')).toBeTruthy()
  })
})
