import { useCallback, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { createPortal } from 'react-dom'
import { Link, NavLink, Outlet, matchPath, useLocation, useNavigationType } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { useMySpace } from '@/hooks/useOrganizations'
import { Sheet } from '@/components/ui/Sheet'
import { bottomTabs, buildNavTree, connectAiLink, isLeafActive, settingsLink, type NavGroup, type NavLeaf } from './nav-tree'
import { NavGroups } from './NavLinks'
import { NavIcon } from './icons'
import { NotificationBell } from './NotificationBell'
import { PullIndicator } from './PullIndicator'
import { usePullToRefresh } from './usePullToRefresh'
import { useTabSwipe } from './useTabSwipe'
import { LanguagePicker } from '@/components/language/LanguagePicker'
import { useLanguageSync } from '@/lib/language'
import { ChromeProvider, useChrome } from './chrome'

/**
 * THE signed-in chrome (spec `docs/superpowers/specs/2026-11-22-one-space-open-api-design.md`
 * §4.2). A LAYOUT ROUTE rendered once around every signed-in page, so moving between pages swaps
 * only the content — the chrome never remounts. Two renderings of one nav tree:
 *   ≥ lg  a paper sidebar: wordmark → Träna → Bygg → account footer (text links).
 *   < lg  a sticky wordmark row on top and a five-tab bottom bar (Idag · Program · Favoriter ·
 *         Flöde · Konto — training icons with labels). Konto opens a sheet with Förmåga ·
 *         Kontoinställningar · Historik (spec 2026-11-26-social-feed-design §5.1).
 * Building is desktop-only: the phone follows, stops following, trains and sees its feed.
 *
 * The chrome never remounts, so neither does the document's scroll: every new page (a tab, a
 * sheet row, a link) starts at the top. Back/forward (POP) keeps the browser's own position.
 *
 * On the phone a horizontal swipe on a bottom-bar page moves to the neighbouring tab
 * (`useTabSwipe`, spec 2026-11-26-social-feed-design §8.2); the page under the top row slides in.
 * Pulling down at the top of any page asks for everything on the screen again (`usePullToRefresh`).
 */
export function AppShell() {
  useScrollTopOnNavigate()
  useLanguageSync()
  const { t } = useTranslation('common')
  const space = useMySpace()
  const spaceId = space?.id ?? null
  const groups = useMemo<NavGroup[]>(() => buildNavTree(t, spaceId), [t, spaceId])
  const { user } = useAuth()
  const tabs = useMemo(() => bottomTabs(t, spaceId, user?.id), [t, spaceId, user?.id])
  const swipe = useTabSwipe(tabs)
  const qc = useQueryClient()
  // everything is marked out of date; what is on the screen is asked for again (and awaited)
  const refreshAll = useCallback(() => qc.invalidateQueries(), [qc])
  const pull = usePullToRefresh(swipe.root, refreshAll)

  return (
    <ChromeProvider>
      <div ref={swipe.root} className="min-h-[100dvh] lg:flex">
        <Sidebar groups={groups} spaceId={spaceId} />
        <div className="min-w-0 flex-1">
          <MobileTopRow spaceId={spaceId} />
          <PullIndicator ref={pull.indicator} refreshing={pull.refreshing} />
          {/* The slide moves the page up to 24% sideways; this clip keeps that movement from ever
              widening the document, independent of the global html/body clip. `clip` (not
              `hidden`) is no scroll container, so sticky elements in the page still stick. */}
          <div className="overflow-x-clip">
            <div ref={swipe.page}>
              <Outlet />
            </div>
          </div>
        </div>
        <BottomBar tabs={tabs} />
      </div>
    </ChromeProvider>
  )
}

/** Scroll to the top when the page (pathname) changes by PUSH/REPLACE; a POP (back/forward) is left alone. */
function useScrollTopOnNavigate() {
  const { pathname } = useLocation()
  const navigationType = useNavigationType()
  useLayoutEffect(() => {
    if (navigationType !== 'POP') window.scrollTo(0, 0)
    // only a new page resets the scroll — not a new navigation type on the same page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])
}

/** The page's main column inside the chrome: `wide` for the builders and lists, `narrow` for the phone-first training pages. */
export function PageColumn({ column, children }: { column: 'wide' | 'narrow' | 'build' | 'studio'; children: ReactNode }) {
  // `build` (Skapa, 2026-12-17): the phone column below lg, a wider one on a computer so the exercise gallery gets its columns.
  // `studio` (2026-12-18): the same as `build` below lg; at lg the studio fills the screen itself — no width cap, no padding.
  const mainColumn = column === 'narrow'
    ? 'mx-auto w-full max-w-[520px] px-5 pt-2 lg:pt-10 lg:pb-14'
    : column === 'build'
      ? 'mx-auto w-full max-w-[520px] px-5 pt-2 lg:max-w-[960px] lg:pt-10 lg:pb-14'
      : column === 'studio'
        ? 'mx-auto w-full max-w-[520px] px-5 pt-2 lg:max-w-none lg:px-0 lg:pt-0 lg:pb-0'
        : 'mx-auto w-full max-w-[1180px] px-[clamp(1.25rem,5vw,3.5rem)] pt-6 lg:pt-12 lg:pb-14'
  return <main className={`${mainColumn} pb-[calc(5rem+env(safe-area-inset-bottom))]`}>{children}</main>
}

function Wordmark({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation('common')
  return (
    <Link to="/" onClick={onNavigate} className="font-display text-[1.45rem] font-bold tracking-[0.04em] text-ink">
      {t('app.name')}
    </Link>
  )
}

/** User-scoped rows under every tree: Koppla din AI · Kontoinställningar · Logga ut. */
function AccountLinks({ spaceId, dense = false, onNavigate }: { spaceId: string | null; dense?: boolean; onNavigate?: () => void }) {
  const { t } = useTranslation('common')
  const { user, signOut } = useAuth()
  const settings = settingsLink(t)
  const connect = spaceId ? connectAiLink(t, spaceId) : null
  const row = `flex items-center ${dense ? 'min-h-[40px] text-[0.95rem]' : 'min-h-[44px] text-[1rem]'} text-muted transition-colors duration-200 hover:text-ink`
  return (
    <div>
      {user?.email ? <p className="mb-1 truncate text-[0.78rem] text-faint">{user.email}</p> : null}
      {connect ? (
        <NavLink to={connect.to} onClick={onNavigate} className={({ isActive }) => `${row} ${isActive ? 'text-ink font-medium' : ''}`}>
          {connect.label}
        </NavLink>
      ) : null}
      <NavLink to={settings.to} onClick={onNavigate} className={({ isActive }) => `${row} ${isActive ? 'text-ink font-medium' : ''}`}>
        {settings.label}
      </NavLink>
      <button type="button" onClick={() => void signOut()} className={`${row} w-full cursor-pointer text-left`}>
        {t('actions.logout')}
      </button>
      <div className="mt-3"><LanguagePicker /></div>
    </div>
  )
}

/** Desktop only (≥ lg). Sticky, full height, paper on a right hairline. The bell sits beside the wordmark. */
function Sidebar({ groups, spaceId }: { groups: NavGroup[]; spaceId: string | null }) {
  // a builder studio is on screen: it is full screen, its back link is the way out (spec 2026-12-18 §4.1)
  const { studio } = useChrome()
  return (
    <aside className={`hidden ${studio ? 'lg:hidden' : 'lg:flex'} lg:sticky lg:top-0 lg:h-[100dvh] lg:w-[248px] lg:shrink-0 lg:flex-col lg:border-r lg:border-line-soft lg:bg-paper lg:px-6 lg:py-6`} data-studio={studio || undefined}>
      <div className="flex min-h-[48px] items-center justify-between gap-2">
        <Wordmark />
        {spaceId ? <NotificationBell spaceId={spaceId} /> : null}
      </div>
      <nav aria-label="Primary" className="mt-6 flex-1 space-y-7 overflow-y-auto overflow-x-hidden">
        <NavGroups groups={groups} dense />
      </nav>
      <div className="mt-6 border-t border-line-soft pt-4">
        <AccountLinks spaceId={spaceId} dense />
      </div>
    </aside>
  )
}

/** Phone only (< lg): the wordmark and the notification bell on a sticky paper row — the page scrolls under it. */
function MobileTopRow({ spaceId }: { spaceId: string | null }) {
  return (
    <div className="sticky top-0 z-30 flex min-h-[52px] items-center justify-between gap-3 border-b border-line-soft bg-paper px-5 lg:hidden">
      <Wordmark />
      {spaceId ? <NotificationBell spaceId={spaceId} /> : null}
    </div>
  )
}

const TAB = 'flex min-h-[64px] min-w-0 flex-1 flex-col items-center justify-center gap-1 [touch-action:manipulation] transition-transform duration-150 active:scale-95'

function TabFace({ leaf, active }: { leaf: NavLeaf; active: boolean }) {
  return (
    <>
      <NavIcon name={leaf.icon ?? 'dumbbell'} active={active} />
      <span className={`max-w-full truncate px-0.5 text-[0.7rem] leading-none ${active ? 'font-semibold' : 'font-medium'}`}>{leaf.label}</span>
    </>
  )
}

/**
 * Phone only (< lg): five tabs on paper above a hairline, safe-area aware. Every tab is a fifth
 * of the width and 64px tall — a thumb cannot miss it — and shows a training icon with its name
 * under it. The page you are on is the solid icon with an ink label; the others are outline
 * icons with a muted label. A tab with a `menu` (Konto) is a button that opens its sheet.
 */
function BottomBar({ tabs }: { tabs: NavLeaf[] }) {
  const { pathname } = useLocation()
  return (
    <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-paper pb-[env(safe-area-inset-bottom)] lg:hidden">
      <div className="mx-auto flex w-full max-w-[560px]">
        {tabs.map((l) =>
          l.menu ? (
            <MenuTab key={l.key} leaf={l} menu={l.menu} />
          ) : (
            <BottomTab key={l.key} leaf={l} active={isLeafActive(l, pathname)} />
          ),
        )}
      </div>
    </nav>
  )
}

/** A tab that navigates; `active` comes from `isLeafActive`, so `alsoActive` (Flöde on a profile) counts. */
function BottomTab({ leaf, active }: { leaf: NavLeaf; active: boolean }) {
  return (
    <Link to={leaf.to} aria-current={active ? 'page' : undefined} className={`${TAB} ${active ? 'text-ink' : 'text-muted'}`}>
      <TabFace leaf={leaf} active={active} />
    </Link>
  )
}

/**
 * The Konto tab: a button that opens a bottom `Sheet` with one 64px row per item (icon · name ·
 * chevron). It is the page you are on when any of its rows' routes is.
 */
function MenuTab({ leaf, menu }: { leaf: NavLeaf; menu: NavLeaf[] }) {
  const { t } = useTranslation('common')
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const active = menu.some((m) => matchPath({ path: m.to, end: m.end ?? false }, pathname) !== null)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-current={active ? 'page' : undefined}
        className={`${TAB} cursor-pointer ${active ? 'text-ink' : 'text-muted'}`}
      >
        <TabFace leaf={leaf} active={active} />
      </button>
      {/* portalled to <body>: inside the fixed bar (z-40) the sheet would be stuck in the bar's stacking context */}
      {open ? createPortal(
        <Sheet label={leaf.label} closeLabel={t('actions.close')} onClose={close} mobileOnly>
          <ul className="m-0 mt-3 list-none divide-y divide-line-soft border-y border-line-soft p-0" data-testid="account-menu">
            {menu.map((m) => (
              <li key={m.key}>
                <NavLink
                  to={m.to}
                  end={m.end}
                  onClick={close}
                  className={({ isActive }) => `flex min-h-[64px] items-center gap-4 px-1 text-[1.05rem] [touch-action:manipulation] active:bg-paper-2 ${isActive ? 'font-semibold text-ink' : 'font-medium text-ink'}`}
                >
                  {({ isActive }) => (
                    <>
                      <span className={isActive ? 'text-ink' : 'text-muted'}><NavIcon name={m.icon ?? 'user'} active={isActive} /></span>
                      <span className="min-w-0 flex-1 truncate">{m.label}</span>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-faint"><path d="m9 6 6 6-6 6" /></svg>
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
          <div className="mt-6" data-testid="account-menu-language">
            <span className="eyebrow eyebrow--faint mb-2 block">{t('language.label')}</span>
            <LanguagePicker size="lg" tone="soft" />
          </div>
        </Sheet>,
        document.body,
      ) : null}
    </>
  )
}
