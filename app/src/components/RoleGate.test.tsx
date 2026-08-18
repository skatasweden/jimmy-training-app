import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import i18n from '../locales'

const state: { orgId: string; org: { id: string; name: string }; role: 'owner' | 'coach' | 'athlete' } = {
  orgId: 'o1',
  org: { id: 'o1', name: 'Klubben' },
  role: 'athlete',
}
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => state }))

import { RoleGate } from './RoleGate'

function TrainProbe() {
  const loc = useLocation()
  return <div data-testid="loc">{loc.pathname}</div>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/o/:orgId/coach" element={<RoleGate roles={['owner', 'coach']}><div>coach</div></RoleGate>} />
        <Route path="/o/:orgId/train" element={<TrainProbe />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('RoleGate', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    state.role = 'athlete'
  })

  it('an athlete visiting /coach lands on /train (UX bounce, D8 role landing)', () => {
    state.role = 'athlete'
    renderAt('/o/o1/coach')
    expect(screen.getByTestId('loc').textContent).toBe('/o/o1/train')
    expect(screen.queryByText('coach')).toBeNull()
  })

  it('a coach visiting /coach renders the gated content', () => {
    state.role = 'coach'
    renderAt('/o/o1/coach')
    expect(screen.getByText('coach')).toBeTruthy()
  })

  it('an owner visiting /coach renders the gated content', () => {
    state.role = 'owner'
    renderAt('/o/o1/coach')
    expect(screen.getByText('coach')).toBeTruthy()
  })
})
