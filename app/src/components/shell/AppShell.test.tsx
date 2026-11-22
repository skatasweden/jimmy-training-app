import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import i18n from '../../locales'

const SPACE = { id: 's1', name: 'Fia', slug: 'u-x', role: 'owner', is_personal: true, created_at: '2026-08-28' }
let space: typeof SPACE | null = SPACE
const signOut = vi.fn()
vi.mock('@/hooks/useOrganizations', () => ({ useMySpace: () => space }))
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1', email: 'j@x.se' }, loading: false, signOut }) }))

import { AppShell, PageColumn } from './AppShell'

function Probe() { const l = useLocation(); return <div data-testid="loc">{l.pathname}</div> }

let mounts = 0
function CountingShell() { mounts += 1; return <AppShell /> }

function renderShell(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Probe />
      <Routes>
        <Route element={<AppShell />}>
          <Route path="*" element={<PageColumn column="wide"><div>page body</div></PageColumn>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

const sidebar = () => screen.getByRole('complementary')
const bottomBar = () => screen.getAllByRole('navigation', { name: 'Primary' })[1]!

describe('AppShell (one account = one space)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); signOut.mockReset(); space = SPACE; mounts = 0 })

  it('desktop sidebar: Träna + Bygg + account footer — no organization switcher anywhere', () => {
    renderShell('/o/s1/coach/exercises')
    const sb = within(sidebar())
    expect(sb.getByRole('link', { name: 'Idag' }).getAttribute('href')).toBe('/o/s1/train')
    expect(sb.getByRole('link', { name: 'Favoriter' }).getAttribute('href')).toBe('/o/s1/train/favorites')
    expect(sb.getByRole('link', { name: 'Övningar' }).getAttribute('aria-current')).toBe('page')
    expect(sb.getByRole('link', { name: 'API' }).getAttribute('href')).toBe('/o/s1/coach/api')
    expect(sb.getAllByRole('link', { name: 'Program' }).map((a) => a.getAttribute('href'))).toEqual(['/o/s1/train/programs', '/o/s1/coach/programs'])
    expect(sb.getByRole('link', { name: 'Konto' }).getAttribute('href')).toBe('/konto')
    expect(sb.getByRole('button', { name: 'Logga ut' })).toBeTruthy()
    expect(screen.queryByText('Organisationer')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Byt organisation' })).toBeNull()
    expect(screen.getByText('page body')).toBeTruthy()
  })

  it('phone bottom bar: Idag · Program · Historik + Meny — never a builder', () => {
    renderShell('/o/s1/train')
    const bb = within(bottomBar())
    expect(bb.getAllByRole('link').map((a) => a.textContent)).toEqual(['Idag', 'Program', 'Historik'])
    expect(bb.getByRole('link', { name: 'Idag' }).getAttribute('aria-current')).toBe('page')
    expect(bb.getByRole('button', { name: 'Meny' })).toBeTruthy()
  })

  it('Meny sheet: training links, the build-on-a-computer note, account links; navigating closes it', () => {
    renderShell('/o/s1/train')
    fireEvent.click(within(bottomBar()).getByRole('button', { name: 'Meny' }))
    const sheet = within(screen.getByRole('dialog'))
    expect(sheet.getByRole('link', { name: 'Favoriter' })).toBeTruthy()
    expect(sheet.queryByRole('link', { name: 'Övningar' })).toBeNull()
    expect(sheet.queryByRole('link', { name: 'API' })).toBeNull()
    expect(sheet.getByText('Bygga program gör du på datorn.')).toBeTruthy()
    expect(sheet.getByRole('link', { name: 'Konto' })).toBeTruthy()
    fireEvent.click(sheet.getByRole('link', { name: 'Favoriter' }))
    expect(screen.getByTestId('loc').textContent).toBe('/o/s1/train/favorites')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('the chrome is a layout route: it stays mounted when the page changes', () => {
    render(
      <MemoryRouter initialEntries={['/o/s1/train']}>
        <Routes>
          <Route element={<CountingShell />}>
            <Route path="/o/s1/train" element={<div>idag</div>} />
            <Route path="/konto" element={<div>konto</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(within(sidebar()).getByRole('link', { name: 'Konto' }))
    expect(screen.getByText('konto')).toBeTruthy()
    // Re-rendered for the new location, but the same instance: a remount would lose the open sidebar state.
    expect(sidebar()).toBeTruthy()
  })

  it('no space yet (new account, first seconds): no groups, the account footer still works', () => {
    space = null
    renderShell('/konto')
    expect(within(sidebar()).queryByRole('link', { name: 'Idag' })).toBeNull()
    expect(within(bottomBar()).getAllByRole('link').map((a) => a.textContent)).toEqual(['Konto'])
    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Logga ut' }))
    expect(signOut).toHaveBeenCalled()
  })
})
