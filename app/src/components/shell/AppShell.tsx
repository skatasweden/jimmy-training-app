import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { useMySpace } from '@/hooks/useOrganizations'
import { Sheet } from '@/components/ui/Sheet'
import { bottomTabs, buildNavTree, phoneGroups, type NavGroup, type NavLeaf } from './nav-tree'
import { NavGroups } from './NavLinks'

/**
 * THE signed-in chrome (spec `docs/superpowers/specs/2026-11-22-one-space-open-api-design.md`
 * §4.2). A LAYOUT ROUTE rendered once around every signed-in page, so moving between pages swaps
 * only the content — the chrome never remounts. One nav tree, two renderings: ≥ lg a paper
 * sidebar (wordmark → Träna → Bygg → account footer); < lg a slim top row + the bottom bar
 * (Idag · Program · Historik) where Meny opens a sheet with the rest. Building is desktop-only:
 * the phone follows, stops following and trains. No dark chrome, no icons, no green in the nav —
 * `accent` stays for the page's one primary action.
 */
export function AppShell() {
  const { t } = useTranslation('common')
  const space = useMySpace()
  const [menuOpen, setMenuOpen] = useState(false)
  const location = useLocation()

  // Navigating anywhere closes the sheet (also covers browser back).
  useEffect(() => { setMenuOpen(false) }, [location.pathname])

  const spaceId = space?.id ?? null
  const groups = useMemo<NavGroup[]>(() => buildNavTree(t, spaceId), [t, spaceId])
  const tabs = useMemo(() => bottomTabs(t, spaceId), [t, spaceId])

  return (
    <div className="min-h-[100dvh] lg:flex">
      <Sidebar groups={groups} />
      <div className="min-w-0 flex-1">
        <MobileTopRow menuOpen={menuOpen} onToggleMenu={() => setMenuOpen((v) => !v)} />
        <Outlet />
      </div>
      <BottomBar tabs={tabs} menuOpen={menuOpen} onToggleMenu={() => setMenuOpen((v) => !v)} />
      {menuOpen ? <MenuSheet groups={phoneGroups(groups)} onClose={() => setMenuOpen(false)} /> : null}
    </div>
  )
}

/** The page's main column inside the chrome: `wide` for the builders and lists, `narrow` for the phone-first training pages. */
export function PageColumn({ column, children }: { column: 'wide' | 'narrow'; children: ReactNode }) {
  const mainColumn = column === 'narrow'
    ? 'mx-auto w-full max-w-[520px] px-5 pt-2 lg:pt-10'
    : 'mx-auto w-full max-w-[1180px] px-[clamp(1.25rem,5vw,3.5rem)] pt-6 lg:pt-12'
  return <main className={`${mainColumn} pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-14`}>{children}</main>
}

function Wordmark({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation('common')
  return (
    <Link to="/" onClick={onNavigate} className="font-display text-[1.45rem] font-bold tracking-[0.04em] text-ink">
      {t('app.name')}
    </Link>
  )
}

/** User-scoped rows under every tree: Konto · Logga ut. */
function AccountLinks({ dense = false, onNavigate }: { dense?: boolean; onNavigate?: () => void }) {
  const { t } = useTranslation('common')
  const { user, signOut } = useAuth()
  const row = `flex items-center ${dense ? 'min-h-[40px] text-[0.95rem]' : 'min-h-[44px] text-[1rem]'} text-muted transition-colors duration-200 hover:text-ink`
  return (
    <div>
      {user?.email ? <p className="mb-1 truncate text-[0.78rem] text-faint">{user.email}</p> : null}
      <NavLink to="/konto" onClick={onNavigate} className={({ isActive }) => `${row} ${isActive ? 'text-ink font-medium' : ''}`}>
        {t('nav.account')}
      </NavLink>
      <button type="button" onClick={() => void signOut()} className={`${row} w-full cursor-pointer text-left`}>
        {t('actions.logout')}
      </button>
    </div>
  )
}

/** Desktop only (≥ lg). Sticky, full height, paper on a right hairline. */
function Sidebar({ groups }: { groups: NavGroup[] }) {
  return (
    <aside className="hidden lg:flex lg:sticky lg:top-0 lg:h-[100dvh] lg:w-[248px] lg:shrink-0 lg:flex-col lg:border-r lg:border-line-soft lg:bg-paper lg:px-6 lg:py-6">
      <Wordmark />
      <nav aria-label="Primary" className="mt-6 flex-1 space-y-7 overflow-y-auto">
        <NavGroups groups={groups} dense />
      </nav>
      <div className="mt-6 border-t border-line-soft pt-4">
        <AccountLinks dense />
      </div>
    </aside>
  )
}

/** Mobile only (< lg): the wordmark on a quiet top row, with Meny on the right. */
function MobileTopRow({ menuOpen, onToggleMenu }: { menuOpen: boolean; onToggleMenu: () => void }) {
  const { t } = useTranslation('common')
  return (
    <div className="flex min-h-[52px] items-center justify-between gap-4 px-5 pt-3 lg:hidden">
      <Wordmark />
      <button
        type="button"
        onClick={onToggleMenu}
        aria-expanded={menuOpen}
        aria-controls="app-menu-sheet"
        className={`shrink-0 text-[0.8rem] font-medium [touch-action:manipulation] transition-colors duration-200 ${menuOpen ? 'text-ink' : 'text-muted'}`}
      >
        {t('nav.menu')}
      </button>
    </div>
  )
}

const tabClass = (isActive: boolean) =>
  `flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 text-[0.8rem] font-medium [touch-action:manipulation] transition-colors duration-200 ${isActive ? 'text-ink' : 'text-faint'}`

/** Mobile only (< lg): Idag · Program · Historik + Meny, paper on a top hairline, safe-area aware. The sheet itself is owned by AppShell (shared with MobileTopRow's Meny button). */
function BottomBar({ tabs, menuOpen, onToggleMenu }: { tabs: NavLeaf[]; menuOpen: boolean; onToggleMenu: () => void }) {
  const { t } = useTranslation('common')
  return (
    <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-paper pb-[env(safe-area-inset-bottom)] lg:hidden">
      <div className="mx-auto flex w-full max-w-[560px]">
        {tabs.map((l) => (
          <NavLink key={l.key} to={l.to} end={l.end} className={({ isActive }) => tabClass(isActive && !menuOpen)}>
            {l.label}
          </NavLink>
        ))}
        <button type="button" onClick={onToggleMenu} aria-expanded={menuOpen} aria-controls="app-menu-sheet" className={tabClass(menuOpen)}>
          {t('nav.menu')}
        </button>
      </div>
    </nav>
  )
}

/** The sheet behind Meny on the phone — the training links, a note that building happens on the computer, and the account links. */
function MenuSheet({ groups, onClose }: { groups: NavGroup[]; onClose: () => void }) {
  const { t } = useTranslation('common')
  return (
    <Sheet id="app-menu-sheet" label={t('nav.menu')} closeLabel={t('nav.closeMenu')} onClose={onClose} mobileOnly>
      <div className="space-y-6 py-5">
        <NavGroups groups={groups} onNavigate={onClose} />
        <p className="text-[0.85rem] leading-[1.6] text-faint">{t('nav.buildOnComputer')}</p>
      </div>
      <div className="border-t border-line-soft pt-4">
        <AccountLinks onNavigate={onClose} />
      </div>
    </Sheet>
  )
}
