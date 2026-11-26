import { useMemo, type ReactNode } from 'react'
import { Link, NavLink, Outlet } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { useMySpace } from '@/hooks/useOrganizations'
import { bottomTabs, buildNavTree, type NavGroup, type NavLeaf } from './nav-tree'
import { NavGroups } from './NavLinks'
import { NavIcon } from './icons'

/**
 * THE signed-in chrome (spec `docs/superpowers/specs/2026-11-22-one-space-open-api-design.md`
 * §4.2). A LAYOUT ROUTE rendered once around every signed-in page, so moving between pages swaps
 * only the content — the chrome never remounts. Two renderings of one nav tree:
 *   ≥ lg  a paper sidebar: wordmark → Träna → Bygg → account footer (text links).
 *   < lg  a sticky wordmark row on top and a five-tab bottom bar (Idag · Program · Favoriter ·
 *         Historik · Konto — training icons with labels). No menu sheet: everything the phone
 *         can do is one tap away.
 * Building is desktop-only: the phone follows, stops following and trains.
 */
export function AppShell() {
  const { t } = useTranslation('common')
  const space = useMySpace()
  const spaceId = space?.id ?? null
  const groups = useMemo<NavGroup[]>(() => buildNavTree(t, spaceId), [t, spaceId])
  const tabs = useMemo(() => bottomTabs(t, spaceId), [t, spaceId])

  return (
    <div className="min-h-[100dvh] lg:flex">
      <Sidebar groups={groups} />
      <div className="min-w-0 flex-1">
        <MobileTopRow />
        <Outlet />
      </div>
      <BottomBar tabs={tabs} />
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
      <nav aria-label="Primary" className="mt-6 flex-1 space-y-7 overflow-y-auto overflow-x-hidden">
        <NavGroups groups={groups} dense />
      </nav>
      <div className="mt-6 border-t border-line-soft pt-4">
        <AccountLinks dense />
      </div>
    </aside>
  )
}

/** Phone only (< lg): the wordmark on a sticky paper row — the page scrolls under it. */
function MobileTopRow() {
  return (
    <div className="sticky top-0 z-30 flex min-h-[52px] items-center border-b border-line-soft bg-paper px-5 lg:hidden">
      <Wordmark />
    </div>
  )
}

/**
 * Phone only (< lg): five tabs on paper above a hairline, safe-area aware. Every tab is a fifth
 * of the width and 64px tall — a thumb cannot miss it — and shows a training icon with its name
 * under it. The page you are on is the solid icon with an ink label; the others are outline
 * icons with a muted label.
 */
function BottomBar({ tabs }: { tabs: NavLeaf[] }) {
  return (
    <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-paper pb-[env(safe-area-inset-bottom)] lg:hidden">
      <div className="mx-auto flex w-full max-w-[560px]">
        {tabs.map((l) => (
          <NavLink
            key={l.key}
            to={l.to}
            end={l.end}
            className={({ isActive }) =>
              `flex min-h-[64px] min-w-0 flex-1 flex-col items-center justify-center gap-1 [touch-action:manipulation] transition-transform duration-150 active:scale-95 ${isActive ? 'text-ink' : 'text-muted'}`
            }
          >
            {({ isActive }) => (
              <>
                <NavIcon name={l.icon ?? 'dumbbell'} active={isActive} />
                <span className={`max-w-full truncate px-0.5 text-[0.7rem] leading-none ${isActive ? 'font-semibold' : 'font-medium'}`}>{l.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  )
}
