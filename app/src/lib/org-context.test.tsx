import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../locales'

type QueryState<T> = { isLoading: boolean; isError: boolean; data: T | undefined }

const orgState: QueryState<{ id: string; name: string; is_personal: boolean }> = { isLoading: true, isError: false, data: undefined }
const roleState: QueryState<{ role: 'owner' | 'coach' | 'athlete' }> = { isLoading: true, isError: false, data: undefined }

vi.mock('@/hooks/useOrganizations', () => ({
  useOrganization: () => orgState,
  useMyRole: () => roleState,
}))

import { OrgProvider, useActiveOrg } from './org-context'

function Probe() {
  const { role } = useActiveOrg()
  return <div data-testid="probe">{role}</div>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<div data-testid="home">home</div>} />
        <Route
          path="/o/:orgId/*"
          element={
            <OrgProvider>
              <Probe />
            </OrgProvider>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

describe('OrgProvider', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    orgState.isLoading = true
    orgState.isError = false
    orgState.data = undefined
    roleState.isLoading = true
    roleState.isError = false
    roleState.data = undefined
  })

  it('shows the loading screen while org + role are loading, no probe rendered', () => {
    renderAt('/o/o1/coach')
    expect(screen.getByText('Laddar …')).toBeTruthy()
    expect(screen.queryByTestId('probe')).toBeNull()
  })

  it('renders NotFound (403 non-member) when the org query errors, no probe rendered', () => {
    orgState.isLoading = false
    orgState.isError = true
    roleState.isLoading = false
    roleState.data = { role: 'athlete' }
    renderAt('/o/o1/coach')
    expect(screen.getByRole('heading', { name: 'Hittades inte' })).toBeTruthy()
    expect(screen.queryByTestId('probe')).toBeNull()
  })

  it('renders the probe with the resolved role once org + role are both loaded', () => {
    orgState.isLoading = false
    orgState.data = { id: 'o1', name: 'Fia', is_personal: true }
    roleState.isLoading = false
    roleState.data = { role: 'owner' }
    renderAt('/o/o1/coach')
    expect(screen.getByTestId('probe').textContent).toBe('owner')
  })

  it('a refresh that fails while the space is on screen keeps it (bad signal in the gym is not "not found")', () => {
    orgState.isLoading = false
    orgState.isError = true
    orgState.data = { id: 'o1', name: 'Fia', is_personal: true }
    roleState.isLoading = false
    roleState.isError = true
    roleState.data = { role: 'owner' }
    renderAt('/o/o1/train')
    expect(screen.getByTestId('probe').textContent).toBe('owner')
  })

  it('an old team organization is not a space: back to / (which forwards to your own space)', () => {
    orgState.isLoading = false
    orgState.data = { id: 'o1', name: 'Klubben', is_personal: false }
    roleState.isLoading = false
    roleState.data = { role: 'athlete' }
    renderAt('/o/o1/train')
    expect(screen.getByTestId('home')).toBeTruthy()
    expect(screen.queryByTestId('probe')).toBeNull()
  })
})
