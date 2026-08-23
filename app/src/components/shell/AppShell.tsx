import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { useOptionalActiveOrg } from '@/lib/org-context'
import { useOrganizations } from '@/hooks/useOrganizations'
import { pickNavOrg, rememberNavOrg } from '@/lib/nav-org'
import { buildNavTree, filterNavByRole, surfaceForRole, surfaceTabs, type NavGroup, type NavLeaf, type NavOrgRef, type Surface } from './nav-tree'
import { NavGroups } from './NavLinks'
import { OrgSwitcher } from './OrgSwitcher'

/**
 * THE signed-in chrome (spec `docs/superpowers/specs/2026-08-23-app-shell-navigation-design.md`).
 * One nav tree, two renderings: ≥ lg a paper sidebar (wordmark → org switcher → groups → account
 * footer); < lg a slim top row + the surface's bottom bar whose 5th tab, Meny, opens a sheet with
 * everything. The chrome ALWAYS points at an org: the URL's inside `/o/:orgId`, else the nav org
 * (last visited, else first membership — `lib/nav-org.ts`) so `/` and `/konto` carry the same menu.
 * No dark chrome, no icons, no green in the nav — `accent` stays for the page's one primary action.
 */
export function AppShell({ surface, column, children }: { surface?: Surface; column: 'wide' | 'narrow'; children: ReactNode }) {
  const { t } = useTranslation('common')
  const active = useOptionalActiveOrg()
  const orgs = useOrganizations()

  const navOrg = useMemo<NavOrgRef | null>(
    () => (active ? { id: active.orgId, name: active.org.name, role: active.role } : pickNavOrg(orgs.data ?? [])),
    [active, orgs.data],
  )
  const activeId = active?.orgId
  useEffect(() => { if (activeId) rememberNavOrg(activeId) }, [activeId])

  const orgId = navOrg?.id ?? null
  const groups = useMemo<NavGroup[]>(() => (navOrg ? filterNavByRole(buildNavTree(t, navOrg.id), navOrg.role) : []), [t, navOrg])
  const effectiveSurface: Surface = surface ?? (navOrg ? surfaceForRole(navOrg.role) : 'coach')
  const tabs = useMemo(() => surfaceTabs(t, effectiveSurface, orgId), [t, effectiveSurface, orgId])

  const mainColumn = column === 'narrow'
    ? 'mx-auto w-full max-w-[520px] px-5 pt-2 lg:pt-10'
    : 'mx-auto w-full max-w-[1180px] px-[clamp(1.25rem,5vw,3.5rem)] pt-6 lg:pt-12'

  return (
    <div className="min-h-[100dvh] lg:flex">
      <Sidebar groups={groups} org={navOrg} />
      <div className="min-w-0 flex-1">
        <MobileTopRow label={active?.org.name ?? null} />
        <main className={`${mainColumn} pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-14`}>{children}</main>
      </div>
      <BottomBar tabs={tabs} groups={groups} org={navOrg} />
    </div>
  )
}

function Wordmark({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation('common')
  return (
    <Link to="/" onClick={onNavigate} className="font-display text-[1.45rem] font-bold tracking-[0.04em] text-ink">
      {t('app.name')}
    </Link>
  )
}

/** User-scoped rows under every tree: Organisationer (`/` — all memberships, open orgs, create) · Konto · Logga ut. */
function AccountLinks({ dense = false, onNavigate }: { dense?: boolean; onNavigate?: () => void }) {
  const { t } = useTranslation('common')
  const { user, signOut } = useAuth()
  const row = `flex items-center ${dense ? 'min-h-[40px] text-[0.95rem]' : 'min-h-[44px] text-[1rem]'} text-muted transition-colors duration-200 hover:text-ink`
  return (
    <div>
      {user?.email ? <p className="mb-1 truncate text-[0.78rem] text-faint">{user.email}</p> : null}
      <NavLink to="/" end onClick={onNavigate} className={({ isActive }) => `${row} ${isActive ? 'text-ink font-medium' : ''}`}>
        {t('nav.orgs')}
      </NavLink>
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
function Sidebar({ groups, org }: { groups: NavGroup[]; org: { id: string; name: string } | null }) {
  return (
    <aside className="hidden lg:flex lg:sticky lg:top-0 lg:h-[100dvh] lg:w-[248px] lg:shrink-0 lg:flex-col lg:border-r lg:border-line-soft lg:bg-paper lg:px-6 lg:py-6">
      <Wordmark />
      {org ? (
        <div className="mt-5 border-b border-line-soft pb-3">
          <OrgSwitcher current={org} />
        </div>
      ) : null}
      <nav aria-label="Primary" className="mt-6 flex-1 space-y-7 overflow-y-auto">
        <NavGroups groups={groups} dense />
      </nav>
      <div className="mt-6 border-t border-line-soft pt-4">
        <AccountLinks dense />
      </div>
    </aside>
  )
}

/** Mobile only (< lg): org name (or wordmark) on a quiet top row. */
function MobileTopRow({ label }: { label: string | null }) {
  return (
    <div className="flex min-h-[52px] items-center justify-between px-5 pt-3 lg:hidden">
      {label ? <span className="eyebrow eyebrow--faint truncate">{label}</span> : <Wordmark />}
    </div>
  )
}

const tabClass = (isActive: boolean) =>
  `flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 text-[0.8rem] font-medium [touch-action:manipulation] transition-colors duration-200 ${isActive ? 'text-ink' : 'text-faint'}`

/** Mobile only (< lg): 4 surface tabs + Meny, paper on a top hairline, safe-area aware. */
function BottomBar({ tabs, groups, org }: { tabs: NavLeaf[]; groups: NavGroup[]; org: { id: string; name: string } | null }) {
  const { t } = useTranslation('common')
  const [open, setOpen] = useState(false)
  const location = useLocation()

  // Navigating anywhere closes the sheet (also covers browser back).
  useEffect(() => { setOpen(false) }, [location.pathname])

  return (
    <>
      <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-paper pb-[env(safe-area-inset-bottom)] lg:hidden">
        <div className="mx-auto flex w-full max-w-[560px]">
          {tabs.map((l) => (
            <NavLink key={l.key} to={l.to} end={l.end} className={({ isActive }) => tabClass(isActive && !open)}>
              {l.label}
            </NavLink>
          ))}
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="app-menu-sheet" className={tabClass(open)}>
            {t('nav.menu')}
          </button>
        </div>
      </nav>
      {open ? <MenuSheet groups={groups} org={org} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

/** The "everything" sheet behind Meny — same tree as the sidebar, plus the org switcher inline and the account links. */
function MenuSheet({ groups, org, onClose }: { groups: NavGroup[]; org: { id: string; name: string } | null; onClose: () => void }) {
  const { t } = useTranslation('common')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose])

  return (
    <div className="lg:hidden">
      <button type="button" aria-label={t('nav.closeMenu')} onClick={onClose} className="fixed inset-0 z-40 bg-ink/20" />
      <div
        id="app-menu-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={t('nav.menu')}
        className="fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto rounded-t-[3px] border-t border-line bg-paper px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-3"
      >
        <div className="mx-auto w-full max-w-[560px]">
          <div className="flex items-center justify-between border-b border-line-soft pb-3">
            <span className="eyebrow eyebrow--faint">{t('nav.menu')}</span>
            <button type="button" onClick={onClose} autoFocus className="min-h-[44px] text-[0.9rem] text-muted hover:text-ink">
              {t('nav.closeMenu')}
            </button>
          </div>
          {org ? (
            <div className="border-b border-line-soft py-2">
              <OrgSwitcher current={org} inline onNavigate={onClose} />
            </div>
          ) : null}
          <div className="space-y-6 py-5">
            <NavGroups groups={groups} onNavigate={onClose} />
          </div>
          <div className="border-t border-line-soft pt-4">
            <AccountLinks onNavigate={onClose} />
          </div>
        </div>
      </div>
    </div>
  )
}
