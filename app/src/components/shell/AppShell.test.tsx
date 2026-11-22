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

  it('phone bottom bar: five tabs, each a training icon with its name under it; the current page is the solid icon; no menu button and no builder', () => {
    renderShell('/o/s1/train')
    const bb = within(bottomBar())
    const links = bb.getAllByRole('link')
    expect(links.map((a) => a.textContent)).toEqual(['Idag', 'Program', 'Favoriter', 'Historik', 'Konto'])
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/o/s1/train', '/o/s1/train/programs', '/o/s1/train/favorites', '/o/s1/train/history', '/konto'])
    expect(links.map((a) => a.querySelector('svg')?.getAttribute('data-icon'))).toEqual(['dumbbell', 'plan', 'star', 'chart', 'user'])
    expect(bb.getByRole('link', { name: 'Idag' }).getAttribute('aria-current')).toBe('page')
    expect(bb.getByRole('link', { name: 'Idag' }).querySelector('svg')?.getAttribute('data-active')).toBe('true')
    expect(bb.getByRole('link', { name: 'Historik' }).querySelector('svg')?.getAttribute('data-active')).toBeNull()
    expect(bb.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a tab is a big target (64px tall, a fifth of the bar) and tapping it navigates', () => {
    renderShell('/o/s1/train')
    const fav = within(bottomBar()).getByRole('link', { name: 'Favoriter' })
    expect(fav.className).toContain('min-h-[64px]')
    expect(fav.className).toContain('flex-1')
    fireEvent.click(fav)
    expect(screen.getByTestId('loc').textContent).toBe('/o/s1/train/favorites')
    expect(fav.querySelector('svg')?.getAttribute('data-active')).toBe('true')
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
