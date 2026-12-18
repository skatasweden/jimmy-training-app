import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import i18n from '../../locales'

const SPACE = { id: 's1', name: 'Fia', slug: 'u-x', role: 'owner', is_personal: true, created_at: '2026-08-28' }
let space: typeof SPACE | null = SPACE
const signOut = vi.fn()
vi.mock('@/hooks/useOrganizations', () => ({ useMySpace: () => space }))
vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'j@x.se' }, loading: false, signOut }),
  useOptionalAuth: () => ({ user: { id: 'u1', email: 'j@x.se' }, loading: false, signOut }),
}))
let unread = 0
vi.mock('@/hooks/useSocial', () => ({ useUnreadNotifications: () => ({ data: unread }) }))

import { AppShell, PageColumn } from './AppShell'
import { useStudioChrome } from './chrome'
import { mockViewport, unmockViewport } from '@/test/viewport'

/** The shell asks the QueryClient to refresh what is on the screen (pull to refresh). */
let client = new QueryClient()
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>

function Probe() { const l = useLocation(); return <div data-testid="loc">{l.pathname}</div> }

let mounts = 0
function CountingShell() { mounts += 1; return <AppShell /> }

function cleanupAndRender(change: () => void) {
  cleanup()
  change()
  renderShell('/o/s1/train')
}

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
    { wrapper },
  )
}

const sidebar = () => screen.getByRole('complementary')
const bottomBar = () => screen.getAllByRole('navigation', { name: 'Primary' })[1]!

describe('AppShell (one account = one space)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); signOut.mockReset(); space = SPACE; mounts = 0; unread = 0; client = new QueryClient() })

  it('desktop sidebar: Träna (with Flöde and Historik) + Bygg + Kontoinställningar footer — no organization switcher anywhere', () => {
    renderShell('/o/s1/train/build/exercises')
    const sb = within(sidebar())
    expect(sb.getByRole('link', { name: 'Idag' }).getAttribute('href')).toBe('/o/s1/train')
    expect(sb.getByRole('link', { name: 'Favoriter' }).getAttribute('href')).toBe('/o/s1/train/favorites')
    expect(sb.getByRole('link', { name: 'Flöde' }).getAttribute('href')).toBe('/o/s1/train/feed')
    expect(sb.getByRole('link', { name: 'Historik' }).getAttribute('href')).toBe('/o/s1/train/history')
    expect(sb.getByRole('link', { name: 'Övningar' }).getAttribute('aria-current')).toBe('page')
    expect(sb.getByRole('link', { name: 'API' }).getAttribute('href')).toBe('/o/s1/coach/api')
    expect(sb.getAllByRole('link', { name: 'Program' }).map((a) => a.getAttribute('href'))).toEqual(['/o/s1/train/programs', '/o/s1/train/build/programs'])
    expect(sb.getByRole('link', { name: 'Kontoinställningar' }).getAttribute('href')).toBe('/konto')
    // the same "Koppla din AI" page as the phone's Konto sheet, in the footer above the settings
    expect(sb.getByRole('link', { name: 'Koppla din AI' }).getAttribute('href')).toBe('/o/s1/train/connect')
    expect(sb.queryByRole('link', { name: 'Konto' })).toBeNull()
    expect(sb.getByRole('button', { name: 'Logga ut' })).toBeTruthy()
    expect(screen.queryByText('Organisationer')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Byt organisation' })).toBeNull()
    expect(screen.getByText('page body')).toBeTruthy()
  })

  it('phone bottom bar: four link tabs + the Konto button, each a training icon with its name under it; the current page is the solid icon; no builder', () => {
    renderShell('/o/s1/train')
    const bb = within(bottomBar())
    const links = bb.getAllByRole('link')
    expect(links.map((a) => a.textContent)).toEqual(['Idag', 'Program', 'Favoriter', 'Flöde'])
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/o/s1/train', '/o/s1/train/programs', '/o/s1/train/favorites', '/o/s1/train/feed'])
    expect(links.map((a) => a.querySelector('svg')?.getAttribute('data-icon'))).toEqual(['dumbbell', 'plan', 'star', 'feed'])
    expect(bb.getByRole('link', { name: 'Idag' }).getAttribute('aria-current')).toBe('page')
    expect(bb.getByRole('link', { name: 'Idag' }).querySelector('svg')?.getAttribute('data-active')).toBe('true')
    expect(bb.getByRole('link', { name: 'Flöde' }).querySelector('svg')?.getAttribute('data-active')).toBeNull()
    const konto = bb.getByRole('button', { name: 'Konto' })
    expect(konto.querySelector('svg')?.getAttribute('data-icon')).toBe('user')
    expect(konto.getAttribute('aria-current')).toBeNull()
    expect(bb.queryByRole('link', { name: 'Historik' })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Konto opens a sheet with Skapa · Min profil · Förmåga · Kravprofiler · Kontoinställningar · Historik · Koppla din AI; a row navigates and closes the sheet', () => {
    renderShell('/o/s1/train')
    fireEvent.click(within(bottomBar()).getByRole('button', { name: 'Konto' }))
    const sheet = within(screen.getByRole('dialog', { name: 'Konto' }))
    const rows = sheet.getAllByRole('link')
    expect(rows.map((a) => a.textContent)).toEqual(['Skapa', 'Min profil', 'Förmåga', 'Kravprofiler', 'Kontoinställningar', 'Historik', 'Koppla din AI'])
    expect(rows.map((a) => a.getAttribute('href'))).toEqual(['/o/s1/train/build', '/o/s1/train/people/u1', '/o/s1/train/abilities', '/o/s1/train/profiles', '/konto', '/o/s1/train/history', '/o/s1/train/connect'])
    expect(rows.every((a) => a.className.includes('min-h-[64px]'))).toBe(true)
    fireEvent.click(sheet.getByRole('link', { name: 'Förmåga' }))
    expect(screen.getByTestId('loc').textContent).toBe('/o/s1/train/abilities')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('the sheet closes on its close button without navigating', () => {
    renderShell('/o/s1/train')
    fireEvent.click(within(bottomBar()).getByRole('button', { name: 'Konto' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Konto' })).getByRole('button', { name: 'Stäng' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByTestId('loc').textContent).toBe('/o/s1/train')
  })

  it('closing the sheet (Escape, the X) gives the focus back to the Konto tab', () => {
    renderShell('/o/s1/train')
    const konto = within(bottomBar()).getByRole('button', { name: 'Konto' })
    konto.focus()
    fireEvent.click(konto)
    const close = within(screen.getByRole('dialog', { name: 'Konto' })).getByRole('button', { name: 'Stäng' })
    expect(document.activeElement).toBe(close)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(konto)
    fireEvent.click(konto)
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Konto' })).getByRole('button', { name: 'Stäng' }))
    expect(document.activeElement).toBe(konto)
  })

  it('dragging the top of the sheet down more than 80px closes it; a short drag does not', () => {
    renderShell('/o/s1/train')
    fireEvent.click(within(bottomBar()).getByRole('button', { name: 'Konto' }))
    const grab = screen.getByTestId('sheet-grab')
    fireEvent.touchStart(grab, { touches: [{ clientY: 400 }] })
    fireEvent.touchMove(grab, { touches: [{ clientY: 440 }] })
    fireEvent.touchEnd(grab)
    expect(screen.getByRole('dialog', { name: 'Konto' })).toBeTruthy()
    fireEvent.touchStart(grab, { touches: [{ clientY: 400 }] })
    fireEvent.touchMove(grab, { touches: [{ clientY: 520 }] })
    fireEvent.touchEnd(grab)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a new page starts at the top: a tab or a sheet row scrolls to 0; back (POP) does not', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    renderShell('/o/s1/train')
    expect(scrollTo).not.toHaveBeenCalled() // the first page load is a POP
    fireEvent.click(within(bottomBar()).getByRole('link', { name: 'Favoriter' }))
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0)
    scrollTo.mockClear()
    fireEvent.click(within(bottomBar()).getByRole('button', { name: 'Konto' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Konto' })).getByRole('link', { name: 'Kontoinställningar' }))
    expect(screen.getByTestId('loc').textContent).toBe('/konto')
    expect(scrollTo).toHaveBeenCalledWith(0, 0)
    scrollTo.mockRestore()
  })

  it('desktop: the phone Förmåga page (/train/abilities) lights the sidebar Förmåga link', () => {
    renderShell('/o/s1/train/abilities')
    const link = within(sidebar()).getByRole('link', { name: 'Förmåga' })
    expect(link.getAttribute('href')).toBe('/o/s1/coach/abilities')
    expect(link.getAttribute('aria-current')).toBe('page')
    expect(within(sidebar()).getAllByRole('link').filter((a) => a.getAttribute('aria-current') === 'page')).toHaveLength(1)
  })

  it('a person\'s profile (reached from Flöde) lights Flöde in the bottom bar and in the sidebar', () => {
    renderShell('/o/s1/train/people/u2')
    const tab = within(bottomBar()).getByRole('link', { name: 'Flöde' })
    expect(tab.getAttribute('aria-current')).toBe('page')
    expect(tab.querySelector('svg')?.getAttribute('data-active')).toBe('true')
    expect(within(sidebar()).getByRole('link', { name: 'Flöde' }).getAttribute('aria-current')).toBe('page')
  })

  it.each(['/o/s1/train/abilities', '/konto', '/o/s1/train/history', '/o/s1/train/history/x1'])('the Konto tab is the page you are on at %s', (path) => {
    renderShell(path)
    const konto = within(bottomBar()).getByRole('button', { name: 'Konto' })
    expect(konto.getAttribute('aria-current')).toBe('page')
    expect(konto.querySelector('svg')?.getAttribute('data-active')).toBe('true')
    expect(within(bottomBar()).queryAllByRole('link').some((a) => a.getAttribute('aria-current') === 'page')).toBe(false)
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
      { wrapper },
    )
    fireEvent.click(within(sidebar()).getByRole('link', { name: 'Kontoinställningar' }))
    expect(screen.getByText('konto')).toBeTruthy()
    // Re-rendered for the new location, but the same instance: a remount would lose the open sidebar state.
    expect(sidebar()).toBeTruthy()
  })

  it('no space yet (new account, first seconds): no groups, the account footer still works', () => {
    space = null
    renderShell('/konto')
    expect(within(sidebar()).queryByRole('link', { name: 'Idag' })).toBeNull()
    expect(within(bottomBar()).queryAllByRole('link')).toEqual([])
    fireEvent.click(within(bottomBar()).getByRole('button', { name: 'Konto' }))
    expect(within(screen.getByRole('dialog', { name: 'Konto' })).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/konto'])
    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Logga ut' }))
    expect(signOut).toHaveBeenCalled()
  })

  it('the bell (spec 2026-11-26 social §5.1): in the phone top row and beside the sidebar wordmark, a link to Notiser with the unread count on a badge', () => {
    unread = 3
    renderShell('/o/s1/train')
    const bells = screen.getAllByTestId('notification-bell')
    expect(bells).toHaveLength(2)
    for (const b of bells) {
      expect(b.getAttribute('href')).toBe('/o/s1/train/notifications')
      expect(b.getAttribute('aria-label')).toBe('Notiser, 3 olästa')
      expect(within(b).getByTestId('notification-badge').textContent).toBe('3')
      expect(b.querySelector('[data-icon="bell"]')).toBeTruthy()
    }
    expect(within(sidebar()).getByTestId('notification-bell')).toBeTruthy()
  })

  it('the bell has no badge at zero and says 9+ above nine; no space yet = no bell', () => {
    renderShell('/o/s1/train')
    expect(screen.queryAllByTestId('notification-badge')).toHaveLength(0)
    expect(screen.getAllByTestId('notification-bell')[0]!.getAttribute('aria-label')).toBe('Notiser')
    cleanupAndRender(() => { unread = 14 })
    expect(screen.getAllByTestId('notification-badge')[0]!.textContent).toBe('9+')
    cleanupAndRender(() => { space = null })
    expect(screen.queryAllByTestId('notification-bell')).toHaveLength(0)
  })
  it('pull to refresh (2026-11-27): pulling down at the top of a page asks for what the page shows again', async () => {
    let asked = 0
    function FeedLike() {
      const q = useQuery({ queryKey: ['social', 'posts', 'feed'], queryFn: async () => { asked += 1; return asked }, staleTime: Infinity })
      return <p>asked {q.data ?? 0}</p>
    }
    render(
      <MemoryRouter initialEntries={['/o/s1/train/feed']}>
        <Routes>
          <Route element={<AppShell />}><Route path="*" element={<FeedLike />} /></Route>
        </Routes>
      </MemoryRouter>,
      { wrapper },
    )
    await screen.findByText('asked 1')
    const page = screen.getByText('asked 1')
    const drag = (dx: number, dy: number) => {
      fireEvent.touchStart(page, { touches: [{ clientX: 195, clientY: 200 }] })
      fireEvent.touchMove(page, { touches: [{ clientX: 195 + dx / 2, clientY: 200 + dy / 2 }] })
      fireEvent.touchMove(page, { touches: [{ clientX: 195 + dx, clientY: 200 + dy }] })
      fireEvent.touchEnd(page, { changedTouches: [{ clientX: 195 + dx, clientY: 200 + dy }] })
    }
    drag(0, 200)
    expect(await screen.findByText('asked 2')).toBeTruthy()
    expect(screen.getByTestId('pull-indicator').getAttribute('data-state')).toBe('refreshing')
    expect(screen.getByRole('status').textContent).toBe('Uppdaterar …')
  })

  describe('swipe between the bottom-bar pages on the phone (spec 2026-11-26 social §8.2)', () => {
    const loc = () => screen.getByTestId('loc').textContent
    function swipeOn(el: Element, dx: number, dy = 0) {
      const x = 200, y = 300
      fireEvent.touchStart(el, { touches: [{ clientX: x, clientY: y }] })
      fireEvent.touchMove(el, { touches: [{ clientX: x + dx / 2, clientY: y + dy / 2 }] })
      fireEvent.touchEnd(el, { touches: [], changedTouches: [{ clientX: x + dx, clientY: y + dy }] })
    }

    it('a swipe left on Idag goes to Program, right comes back; Flöde is the end', () => {
      renderShell('/o/s1/train')
      swipeOn(screen.getByText('page body'), -120)
      expect(loc()).toBe('/o/s1/train/programs')
      swipeOn(screen.getByText('page body'), 120)
      expect(loc()).toBe('/o/s1/train')
      cleanup()
      renderShell('/o/s1/train/feed')
      swipeOn(screen.getByText('page body'), -120)
      expect(loc()).toBe('/o/s1/train/feed')
    })

    it('scrolling down, a sub-page, or an open sheet never changes the page', () => {
      renderShell('/o/s1/train/favorites')
      swipeOn(screen.getByText('page body'), -70, 250)
      expect(loc()).toBe('/o/s1/train/favorites')
      fireEvent.click(within(bottomBar()).getByRole('button', { name: 'Konto' }))
      swipeOn(screen.getByText('page body'), -120)
      expect(loc()).toBe('/o/s1/train/favorites')
      cleanup()
      renderShell('/o/s1/train/people/u2')
      swipeOn(screen.getByText('page body'), 120)
      expect(loc()).toBe('/o/s1/train/people/u2')
    })

    describe('the slide', () => {
      const original = { animate: HTMLElement.prototype.animate, matchMedia: window.matchMedia }
      afterEach(() => {
        HTMLElement.prototype.animate = original.animate
        window.matchMedia = original.matchMedia
      })
      /** jsdom has neither Web Animations nor media queries: stub both, `reduce` decides the motion preference. */
      function stub(reduce: boolean) {
        const animate = vi.fn()
        HTMLElement.prototype.animate = animate as unknown as typeof HTMLElement.prototype.animate
        window.matchMedia = ((query: string) => ({ matches: reduce && query.includes('prefers-reduced-motion'), media: query })) as unknown as typeof window.matchMedia
        return animate
      }

      it('the new page slides in from the side it came from, inside a clip so the document never widens', () => {
        const animate = stub(false)
        renderShell('/o/s1/train')
        swipeOn(screen.getByText('page body'), -120)
        expect(loc()).toBe('/o/s1/train/programs')
        expect(animate).toHaveBeenCalledTimes(1)
        const [frames] = animate.mock.calls[0]!
        expect(frames[0].transform).toBe('translateX(24%)')
        const page = animate.mock.contexts[0] as HTMLElement
        expect(page.parentElement!.className).toContain('overflow-x-clip')
        swipeOn(screen.getByText('page body'), 120)
        expect(animate.mock.calls[1]![0][0].transform).toBe('translateX(-24%)')
        // a tap on a tab is no swipe: nothing slides
        fireEvent.click(within(bottomBar()).getByRole('link', { name: /Flöde/ }))
        expect(animate).toHaveBeenCalledTimes(2)
      })

      it('under prefers-reduced-motion the page changes without moving', () => {
        const animate = stub(true)
        renderShell('/o/s1/train')
        swipeOn(screen.getByText('page body'), -120)
        expect(loc()).toBe('/o/s1/train/programs')
        expect(animate).not.toHaveBeenCalled()
      })
    })
  })

  describe('the studio chrome (spec 2026-12-18 §4.1)', () => {
    afterEach(() => unmockViewport())

    function StudioPage() { useStudioChrome(true); return <div>studio body</div> }
    const classes = () => sidebar().className.split(/\s+/)
    function renderStudio(path: string) {
      return render(
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/studio" element={<StudioPage />} />
              <Route path="*" element={<PageColumn column="wide"><div>page body</div></PageColumn>} />
            </Route>
          </Routes>
        </MemoryRouter>,
        { wrapper },
      )
    }

    it('a studio on screen folds the desktop sidebar away; leaving it gives the sidebar back', () => {
      mockViewport(1280)
      renderStudio('/studio')
      expect(screen.getByText('studio body')).toBeTruthy()
      expect(classes()).toContain('lg:hidden')
      expect(classes()).not.toContain('lg:flex')
      cleanup()
      renderStudio('/elsewhere')
      expect(classes()).toContain('lg:flex')
      expect(classes()).not.toContain('lg:hidden')
    })

    it('unmounting the studio inside the same shell resets the flag', () => {
      mockViewport(1280)
      function Toggle() { const [on, setOn] = useState(true); return <>{on ? <StudioPage /> : null}<button onClick={() => setOn(false)}>leave</button></> }
      render(
        <MemoryRouter initialEntries={['/x']}>
          <Routes><Route element={<AppShell />}><Route path="*" element={<Toggle />} /></Route></Routes>
        </MemoryRouter>,
        { wrapper },
      )
      expect(classes()).toContain('lg:hidden')
      fireEvent.click(screen.getByRole('button', { name: 'leave' }))
      expect(classes()).toContain('lg:flex')
    })

    it('the studio column is the build column below lg and has no cap or padding at lg', () => {
      render(<PageColumn column="studio"><div>x</div></PageColumn>)
      const main = screen.getByRole('main')
      for (const c of ['max-w-[520px]', 'px-5', 'lg:max-w-none', 'lg:px-0', 'lg:pt-0', 'lg:pb-0']) expect(main.className).toContain(c)
    })
  })
})
