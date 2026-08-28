import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import i18n from '../../locales'

const orgs: Array<{ id: string; name: string; slug: string; role: string; is_personal: boolean; created_at: string }> = []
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

/** `picker: true` = the explicit visit (the sidebar's Organisationer link) — no auto-forward. */
function renderPicker(state?: { picker: boolean }) {
  return render(
    <MemoryRouter initialEntries={[state ? { pathname: '/', state } : '/']}>
      <Probe />
      <Routes>
        <Route path="/" element={<OrgPickerPage />} />
        <Route path="/o/:orgId/*" element={<div>org page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('OrgPickerPage (auto-forward to the personal space, explicit picker via state)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); orgs.length = 0; openOrgs.length = 0; joinMutate.mockReset(); localStorage.clear() })

  it('with exactly one org (the personal space) it auto-forwards to its landing', async () => {
    orgs.push({ id: 'o1', name: 'Pia', slug: 'u-abc', role: 'owner', is_personal: true, created_at: '2026-08-28' })
    renderPicker()
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/o/o1/coach'))
  })

  it('an explicit visit (state.picker) with one org stays on the picker and labels it Mitt utrymme', () => {
    orgs.push({ id: 'o1', name: 'Pia', slug: 'u-abc', role: 'owner', is_personal: true, created_at: '2026-08-28' })
    renderPicker({ picker: true })
    expect(screen.getByTestId('loc').textContent).toBe('/')
    expect(within(screen.getByRole('main')).getByText('Mitt utrymme')).toBeTruthy()
  })

  it('with two orgs the picker renders (no auto-forward); the personal space is labeled and listed first', () => {
    orgs.push({ id: 'o2', name: 'Skidklubben', slug: 'skidklubben', role: 'athlete', is_personal: false, created_at: '2026-08-18' })
    orgs.push({ id: 'o1', name: 'Pia', slug: 'u-abc', role: 'owner', is_personal: true, created_at: '2026-08-28' })
    renderPicker()
    expect(screen.getByTestId('loc').textContent).toBe('/')
    const main = within(screen.getByRole('main'))
    const rows = main.getAllByRole('link', { name: /Öppna/ })
    expect(rows[0]!.getAttribute('href')).toBe('/o/o1/coach')
    expect(rows[1]!.getAttribute('href')).toBe('/o/o2/train')
    expect(main.getByText('Mitt utrymme')).toBeTruthy()
    expect(main.queryByText('Pia')).toBeNull()
  })

  it('open orgs I am not in are listed with a "Följ" button; joining navigates to /train', async () => {
    orgs.push({ id: 'o1', name: 'Skidklubben', slug: 'skidklubben', role: 'owner', is_personal: false, created_at: '2026-08-18' })
    openOrgs.push({ id: 'fs', name: 'Sisu Ski', slug: 'sisu-ski' })
    joinMutate.mockResolvedValue({ org_id: 'fs', role: 'athlete', created: true })
    renderPicker({ picker: true })
    expect(screen.getByRole('heading', { name: 'Öppna organisationer' })).toBeTruthy()
    expect(screen.getByText('Sisu Ski')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Följ' }))
    expect(joinMutate).toHaveBeenCalledWith('fs')
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/o/fs/train'))
  })

  it('with zero orgs and no open orgs there is no "Öppna organisationer" section', () => {
    renderPicker()
    expect(screen.queryByRole('heading', { name: 'Öppna organisationer' })).toBeNull()
  })

  it('the "Ny organisation" header action opens the create form (no first-run welcome anywhere)', () => {
    orgs.push({ id: 'o2', name: 'Skidklubben', slug: 'skidklubben', role: 'owner', is_personal: false, created_at: '2026-08-18' })
    orgs.push({ id: 'o1', name: 'Pia', slug: 'u-abc', role: 'owner', is_personal: true, created_at: '2026-08-28' })
    renderPicker()
    expect(screen.queryByRole('heading', { name: 'Kom igång' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Är du coach?' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ny organisation' }))
    expect(screen.getByLabelText('Organisationens namn')).toBeTruthy()
  })
})
