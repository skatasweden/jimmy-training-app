import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import i18n from '../../locales'

const ALL_ORGS = [
  { id: 'o1', name: 'Skidklubben', slug: 'skidklubben', role: 'owner', created_at: '2026-08-18' },
  { id: 'o2', name: 'Klubben', slug: 'klubben', role: 'athlete', created_at: '2026-08-18' },
]
const orgs = [...ALL_ORGS]
const signOut = vi.fn()
let activeOrg: { orgId: string; org: { id: string; name: string }; role: string } | null = null
vi.mock('@/hooks/useOrganizations', () => ({
  useOrganizations: () => ({ data: orgs, isLoading: false, isError: false }),
}))
vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'j@x.se' }, loading: false, signOut }),
  roleLanding: (id: string, role: string) => (role === 'athlete' ? `/o/${id}/train` : `/o/${id}/coach`),
}))
vi.mock('@/lib/org-context', () => ({
  useOptionalActiveOrg: () => activeOrg,
}))

import { AppShell } from './AppShell'

function Probe() { const l = useLocation(); return <div data-testid="loc">{l.pathname}</div> }

function renderShell(path: string, surface?: 'coach' | 'train') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Probe />
      <Routes>
        <Route path="*" element={<AppShell surface={surface} column="wide"><div>page body</div></AppShell>} />
      </Routes>
    </MemoryRouter>,
  )
}

const sidebar = () => screen.getByRole('complementary')
const bottomBar = () => screen.getAllByRole('navigation', { name: 'Primary' })[1]!

describe('AppShell', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); signOut.mockReset(); activeOrg = null; localStorage.clear(); orgs.splice(0, orgs.length, ...ALL_ORGS) })

  it('coach in an org: sidebar has both groups, org switcher, account footer; bottom bar has 4 tabs + Meny', () => {
    activeOrg = { orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'coach' }
    renderShell('/o/o1/coach/athletes', 'coach')
    const sb = within(sidebar())
    expect(sb.getByRole('link', { name: 'Övningar' }).getAttribute('href')).toBe('/o/o1/coach/exercises')
    expect(sb.getByRole('link', { name: 'Idag' }).getAttribute('href')).toBe('/o/o1/train')
    expect(sb.getByRole('link', { name: 'Atleter' }).getAttribute('aria-current')).toBe('page')
    expect(sb.getByRole('button', { name: 'Byt organisation' }).textContent).toContain('Skidklubben')
    expect(sb.getByRole('link', { name: 'Organisationer' }).getAttribute('href')).toBe('/')
    expect(sb.getByRole('link', { name: 'Konto' }).getAttribute('href')).toBe('/konto')
    expect(sb.getByRole('button', { name: 'Logga ut' })).toBeTruthy()
    const bb = within(bottomBar())
    expect(bb.getAllByRole('link').map((a) => a.textContent)).toEqual(['Hem', 'Atleter', 'Pass', 'Program'])
    expect(bb.getByRole('button', { name: 'Meny' })).toBeTruthy()
    expect(screen.getByText('page body')).toBeTruthy()
  })

  it('athlete in an org: no coach links anywhere (sidebar, bar, sheet)', () => {
    activeOrg = { orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'athlete' }
    renderShell('/o/o1/train', 'train')
    expect(within(sidebar()).queryByRole('link', { name: 'Övningar' })).toBeNull()
    expect(within(bottomBar()).getAllByRole('link').map((a) => a.textContent)).toEqual(['Idag', 'Program', 'Favoriter', 'Historik'])
    fireEvent.click(within(bottomBar()).getByRole('button', { name: 'Meny' }))
    const sheet = within(screen.getByRole('dialog', { name: 'Meny' }))
    expect(sheet.queryByRole('link', { name: 'Atleter' })).toBeNull()
    expect(sheet.getByRole('link', { name: 'Historik' }).getAttribute('href')).toBe('/o/o1/train/history')
  })

  it('Meny sheet: lists everything, the org switcher lists memberships, navigation closes it, Esc closes it', () => {
    activeOrg = { orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'owner' }
    renderShell('/o/o1/train', 'train')
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(within(bottomBar()).getByRole('button', { name: 'Meny' }))
    const sheet = within(screen.getByRole('dialog', { name: 'Meny' }))
    // every coach + train link, account, logout
    for (const name of ['Hem', 'Övningar', 'Pass', 'Program', 'Atleter', 'Medlemmar', 'API', 'Inställningar', 'Idag', 'Favoriter', 'Historik', 'Konto']) {
      expect(sheet.getAllByRole('link', { name }).length).toBeGreaterThan(0)
    }
    expect(sheet.getByRole('button', { name: 'Logga ut' })).toBeTruthy()
    // org switcher inline
    fireEvent.click(sheet.getByRole('button', { name: 'Byt organisation' }))
    expect(sheet.getByRole('link', { name: /Klubben Atlet/ }).getAttribute('href')).toBe('/o/o2/train')
    expect(sheet.getByRole('link', { name: 'Organisationer' }).getAttribute('href')).toBe('/')
    // navigating closes
    fireEvent.click(sheet.getByRole('link', { name: 'Medlemmar' }))
    expect(screen.getByTestId('loc').textContent).toBe('/o/o1/coach/members')
    expect(screen.queryByRole('dialog')).toBeNull()
    // Esc closes
    fireEvent.click(within(bottomBar()).getByRole('button', { name: 'Meny' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('mobile top row: its own Meny button opens the same "everything" sheet', () => {
    activeOrg = { orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'owner' }
    renderShell('/o/o1/coach', 'coach')
    // Two Meny buttons: top row first in the DOM, bottom bar's 5th tab second.
    const [topMeny] = screen.getAllByRole('button', { name: 'Meny' })
    expect(topMeny).not.toBe(within(bottomBar()).getByRole('button', { name: 'Meny' }))
    fireEvent.click(topMeny!)
    const sheet = within(screen.getByRole('dialog', { name: 'Meny' }))
    expect(sheet.getByRole('link', { name: 'Inställningar' }).getAttribute('href')).toBe('/o/o1/coach/settings')
    fireEvent.click(topMeny!)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('outside /o/:orgId (/konto): the chrome carries the FIRST membership\'s menu — switcher, its groups, Konto active', () => {
    renderShell('/konto')
    const sb = within(sidebar())
    expect(sb.getByRole('button', { name: 'Byt organisation' }).textContent).toContain('Skidklubben')
    expect(sb.getByRole('link', { name: 'Övningar' }).getAttribute('href')).toBe('/o/o1/coach/exercises')
    expect(sb.getByRole('link', { name: 'Konto' }).getAttribute('aria-current')).toBe('page')
    // owner → coach tabs on the bottom bar
    expect(within(bottomBar()).getAllByRole('link').map((a) => a.textContent)).toEqual(['Hem', 'Atleter', 'Pass', 'Program'])
  })

  it('outside /o/:orgId: the LAST VISITED org wins (remembered when an org page rendered)', () => {
    activeOrg = { orgId: 'o2', org: { id: 'o2', name: 'Klubben' }, role: 'athlete' }
    const first = renderShell('/o/o2/train', 'train')
    first.unmount()
    activeOrg = null
    renderShell('/')
    const sb = within(sidebar())
    expect(sb.getByRole('button', { name: 'Byt organisation' }).textContent).toContain('Klubben')
    expect(sb.queryByRole('link', { name: 'Övningar' })).toBeNull()
    expect(sb.getByRole('link', { name: 'Idag' }).getAttribute('href')).toBe('/o/o2/train')
    // athlete → train tabs
    expect(within(bottomBar()).getAllByRole('link').map((a) => a.textContent)).toEqual(['Idag', 'Program', 'Favoriter', 'Historik'])
  })

  it('a remembered org that is no longer a membership falls back to the first', () => {
    localStorage.setItem('nav:orgId', 'gone')
    renderShell('/')
    expect(within(sidebar()).getByRole('button', { name: 'Byt organisation' }).textContent).toContain('Skidklubben')
    expect(within(sidebar()).getByRole('link', { name: 'Organisationer' }).getAttribute('aria-current')).toBe('page')
  })

  it('zero memberships: no groups, no switcher, bar = Organisationer + Konto, footer still there', () => {
    orgs.length = 0
    renderShell('/')
    const sb = within(sidebar())
    expect(sb.queryByRole('button', { name: 'Byt organisation' })).toBeNull()
    expect(sb.queryByRole('link', { name: 'Idag' })).toBeNull()
    expect(sb.getByRole('button', { name: 'Logga ut' })).toBeTruthy()
    expect(within(bottomBar()).getAllByRole('link').map((a) => a.textContent)).toEqual(['Organisationer', 'Konto'])
  })

  it('logout calls signOut', () => {
    renderShell('/')
    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Logga ut' }))
    expect(signOut).toHaveBeenCalledTimes(1)
  })
})
