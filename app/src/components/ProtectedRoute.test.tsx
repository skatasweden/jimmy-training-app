import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import i18n from '../locales'

const authState = { user: null as null | { id: string }, loading: false }
vi.mock('@/lib/auth', () => ({ useAuth: () => authState }))

import { ProtectedRoute } from './ProtectedRoute'

function LoginProbe() {
  const loc = useLocation()
  return <div data-testid="login">{loc.pathname + loc.search}</div>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<LoginProbe />} />
        <Route path="/konto" element={<ProtectedRoute><div>secret</div></ProtectedRoute>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('ProtectedRoute', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); authState.user = null; authState.loading = false })

  it('redirects a signed-out visitor to /login with the current path as ?redirect=', () => {
    renderAt('/konto?tab=x')
    expect(screen.getByTestId('login').textContent).toBe('/login?redirect=%2Fkonto%3Ftab%3Dx')
  })
  it('renders children when signed in', () => {
    authState.user = { id: 'u1' }
    renderAt('/konto')
    expect(screen.getByText('secret')).toBeTruthy()
  })
  it('shows the loading state while the session resolves (no redirect flash)', () => {
    authState.loading = true
    renderAt('/konto')
    expect(screen.queryByTestId('login')).toBeNull()
    expect(screen.getByText('Laddar …')).toBeTruthy()
  })
})
